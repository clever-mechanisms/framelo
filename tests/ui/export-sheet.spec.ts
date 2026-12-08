import { installDesktopBridge } from "./bridge";
import { expect, type Locator, type Page, test } from "./test";

async function openEditor(page: Page) {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect
		.poll(
			() =>
				page
					.locator("video")
					.evaluateAll((videos) =>
						videos.some((video) => (video as HTMLVideoElement).readyState >= 2),
					),
			{ timeout: 20000 },
		)
		.toBe(true);
}

function choice(sheet: Locator, group: string, option: string) {
	return sheet
		.getByRole("grid", { name: group, exact: true })
		.getByRole("row", { name: option, exact: true });
}

async function expectSelected(sheet: Locator, group: string, option: string) {
	await expect(choice(sheet, group, option)).toHaveAttribute("aria-selected", "true");
}

async function expectNoDestination(sheet: Locator) {
	for (const option of [
		"YouTube or a website",
		"X or LinkedIn",
		"Reels, Shorts, TikTok",
		"Best quality",
		"Custom",
	]) {
		await expect(choice(sheet, "Where is this video going?", option)).toHaveAttribute(
			"aria-selected",
			"false",
		);
	}
}

function openSheet(page: Page) {
	return page.getByRole("button", { name: "Export", exact: true }).click();
}

type ClosingSheetWindow = { closingSheetButtons: Set<string> };

/**
 * Records every button the open sheet shows from now until it is gone, so a test can check
 * what the sheet showed while it faded out. Returns a reader for the labels it saw.
 */
async function recordSheetButtonsUntilClosed(page: Page) {
	await page.evaluate(() => {
		const seen = new Set<string>();
		(window as unknown as ClosingSheetWindow).closingSheetButtons = seen;
		const observer = new MutationObserver(() => {
			const dialog = document.querySelector('[role="dialog"]');
			if (!dialog) {
				observer.disconnect();
				return;
			}
			for (const button of dialog.querySelectorAll("button")) {
				seen.add(button.textContent?.trim() ?? "");
			}
		});
		observer.observe(document.body, { subtree: true, childList: true, characterData: true });
	});
	return () =>
		page.evaluate(() => [...(window as unknown as ClosingSheetWindow).closingSheetButtons]);
}

test("export sheet maps destinations onto the export settings", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	await openSheet(page);
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	await expect(sheet).toBeVisible();
	const destinations = "Where is this video going?";

	// Untouched defaults are not "Custom": no card is highlighted yet.
	await expectNoDestination(sheet);
	await expectSelected(sheet, "Resolution", "Original");

	// Fixed resolution steps; the ones above the 640x360 fixture are not offered.
	for (const label of ["720p", "1080p", "1440p"]) {
		await expect(choice(sheet, "Resolution", label)).toHaveAttribute("aria-disabled", "true");
	}
	await expect(choice(sheet, "Resolution", "Original")).not.toHaveAttribute(
		"aria-disabled",
		"true",
	);
	await expect(
		sheet.getByText("Sizes larger than the original (640 × 360) aren't offered."),
	).toBeVisible();

	// The fixture is 640x360: every 1080p pick keeps the original size.
	await choice(sheet, destinations, "Best quality").click();
	await expectSelected(sheet, destinations, "Best quality");
	await expectSelected(sheet, "Resolution", "Original");
	await expectSelected(sheet, "Smoothness", "60 fps");
	await expectSelected(sheet, "Quality", "Best");
	await expect(sheet.getByText("Output 640 × 360")).toBeVisible();

	await choice(sheet, destinations, "X or LinkedIn").click();
	await expectSelected(sheet, destinations, "X or LinkedIn");
	await expectSelected(sheet, "Smoothness", "30 fps");
	await expectSelected(sheet, "Quality", "Smaller");
	// Every hint stays in the layout (so the sheet keeps its height); only the current one shows.
	await expect(sheet.getByText(/^Keeps the most detail/)).toBeHidden();
	await expect(sheet.getByText(/^Smallest file and fastest export/)).toBeVisible();

	// Changing a value the destination set falls back to Custom.
	await choice(sheet, "Smoothness", "24 fps").click();
	await expectSelected(sheet, destinations, "Custom");

	// The vertical pick switches the canvas to 9:16; another pick restores it.
	await choice(sheet, destinations, "Reels, Shorts, TikTok").click();
	await expectSelected(sheet, destinations, "Reels, Shorts, TikTok");
	await expect(sheet.getByText("Output 360 × 640")).toBeVisible();
	await choice(sheet, destinations, "YouTube or a website").click();
	await expectSelected(sheet, destinations, "YouTube or a website");
	await expectSelected(sheet, "Smoothness", "60 fps");
	await expectSelected(sheet, "Quality", "Balanced");
	await expect(sheet.getByText("Output 640 × 360")).toBeVisible();

	await choice(sheet, "Smoothness", "24 fps").click();
	await expectSelected(sheet, destinations, "Custom");

	// Codec lives under More options, with its explanation.
	const hevc = sheet.getByRole("radio", { name: /HEVC/ });
	await expect(hevc).toBeHidden();
	await sheet.getByRole("button", { name: "More options" }).click();
	await expect(sheet.getByRole("radio", { name: /H\.264/ })).toBeChecked();
	await expect(sheet.getByText("Plays everywhere. Recommended.")).toBeVisible();
	await sheet.getByText("HEVC", { exact: true }).click();
	await expect(hevc).toBeChecked();
	await expect(sheet.getByText(/Won't play in Firefox/)).toBeVisible();

	await expect(sheet.getByText("You pick where to save it")).toBeVisible();
	await expect(sheet.getByText(/^MP4 video · 0:0\d · Up to about [\d.]+ MB$/)).toBeVisible();
	for (const scheme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await page.screenshot({
			path: `test-results/export-sheet-${scheme}.png`,
			animations: "disabled",
		});
	}
	await page.emulateMedia({ colorScheme: "light" });

	await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(sheet).toHaveCount(0);

	// Choices persist: reopening shows the custom settings picked above.
	await openSheet(page);
	await expectSelected(sheet, "Smoothness", "24 fps");
	await expectSelected(sheet, destinations, "Custom");
	await expect(sheet.getByRole("button", { name: "Export video", exact: true })).toBeVisible();
	// The sheet is modal and centered: the backdrop beside it and Escape both close it.
	await page.mouse.click(1380, 500);
	await expect(sheet).toHaveCount(0);
	await openSheet(page);
	await expect(sheet).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);

	// Escape also closes it while focus is on an option the user just picked.
	for (const [group, option] of [
		["Smoothness", "30 fps"],
		["Quality", "Best"],
		["Resolution", "Original"],
		[destinations, "Best quality"],
	] as const) {
		await openSheet(page);
		await choice(sheet, group, option).click();
		await expect(choice(sheet, group, option)).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(sheet).toHaveCount(0);
	}
});

test("destination picks preview the canvas shape and closing without exporting restores it", async ({
	page,
}) => {
	test.setTimeout(90000);
	await openEditor(page);
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	const destinations = "Where is this video going?";
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await expect(aspectRatio).toContainText("16:9 · Widescreen");

	// Looking at the vertical pick and cancelling leaves the project as it was.
	await openSheet(page);
	await choice(sheet, destinations, "Reels, Shorts, TikTok").click();
	await expect(sheet.getByText("Output 360 × 640")).toBeVisible();
	await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(aspectRatio).toContainText("16:9 · Widescreen");
	await openSheet(page);
	await choice(sheet, destinations, "Reels, Shorts, TikTok").click();
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
	await expect(aspectRatio).toContainText("16:9 · Widescreen");

	// On a vertical project the widescreen picks switch to 16:9 and stay selected.
	await aspectRatio.click();
	await page.getByRole("option", { name: "9:16 · Vertical", exact: true }).click();
	await expect(aspectRatio).toContainText("9:16 · Vertical");
	await openSheet(page);
	await expect(sheet.getByText("Output 360 × 640")).toBeVisible();
	await choice(sheet, destinations, "YouTube or a website").click();
	await expectSelected(sheet, destinations, "YouTube or a website");
	await expect(sheet.getByText("Output 640 × 360")).toBeVisible();
	await choice(sheet, destinations, "X or LinkedIn").click();
	await expectSelected(sheet, destinations, "X or LinkedIn");
	await expect(sheet.getByText("Output 640 × 360")).toBeVisible();
	// Best quality keeps the project's own shape.
	await choice(sheet, destinations, "Best quality").click();
	await expectSelected(sheet, destinations, "Best quality");
	await expect(sheet.getByText("Output 360 × 640")).toBeVisible();
	await choice(sheet, destinations, "YouTube or a website").click();
	await expect(sheet.getByText("Output 640 × 360")).toBeVisible();
	await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(aspectRatio).toContainText("9:16 · Vertical");
});

test("the project keeps the picked shape once it is exported", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	await page.evaluate(() => {
		window.electronAPI.saveExportedVideo = async () => ({
			success: true,
			path: "/Users/demo/Downloads/demo.mp4",
		});
	});
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await openSheet(page);
	await choice(sheet, "Where is this video going?", "Reels, Shorts, TikTok").click();
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	// A successful export closes the sheet on its own.
	await expect(sheet).toHaveCount(0, { timeout: 45000 });
	await expect(aspectRatio).toContainText("9:16 · Vertical");
});

test("closing the sheet while a vertical export renders keeps the shape it exports", async ({
	page,
}) => {
	test.setTimeout(90000);
	await openEditor(page);
	await page.evaluate(() => {
		const save = window as unknown as { __savedExports: number };
		save.__savedExports = 0;
		window.electronAPI.saveExportedVideo = async () => {
			save.__savedExports += 1;
			return { success: true, path: "/Users/demo/Downloads/demo.mp4" };
		};
	});
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await expect(aspectRatio).toContainText("16:9 · Widescreen");
	await openSheet(page);
	await choice(sheet, "Where is this video going?", "Reels, Shorts, TikTok").click();
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	await expect(sheet.getByText("Rendering your file.")).toBeVisible();
	// Escape hides the sheet but the export keeps going, so the canvas stays vertical.
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
	await expect(aspectRatio).toContainText("9:16 · Vertical");
	await expect
		.poll(
			() =>
				page.evaluate(
					() => (window as unknown as { __savedExports: number }).__savedExports,
				),
			{
				timeout: 45000,
			},
		)
		.toBe(1);
	await expect(aspectRatio).toContainText("9:16 · Vertical");
});

test("the Export button shows an export that keeps running after the sheet closes", async ({
	page,
}) => {
	test.setTimeout(90000);
	await openEditor(page);
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	await openSheet(page);
	// A pick that keeps the canvas, so nothing else re-renders the sheet when the export starts.
	await choice(sheet, "Where is this video going?", "Best quality").click();
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	await expect(sheet.getByText("Rendering your file.")).toBeVisible();
	// "Export video" is gone, but focus stays in the sheet, so Escape still closes it.
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
	const running = page.getByRole("button", { name: /^Exporting( \d+%)?$/ });
	await expect(running).toBeVisible();
	await expect(page.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
	// It reopens the progress, where the export can be cancelled.
	await running.click();
	await expect(sheet.getByText("Rendering your file.")).toBeVisible();
	await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();
});

test("a cancelled or failed vertical export puts the project's shape back", async ({ page }) => {
	test.setTimeout(120000);
	await openEditor(page);
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await expect(aspectRatio).toContainText("16:9 · Widescreen");

	// Cancelled while rendering: nothing was exported.
	await openSheet(page);
	await choice(sheet, "Where is this video going?", "Reels, Shorts, TikTok").click();
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	await expect(sheet.getByText("Rendering your file.")).toBeVisible();
	let shownWhileClosing = await recordSheetButtonsUntilClosed(page);
	await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(sheet).toHaveCount(0);
	// The sheet fades out on its progress, without remounting the settings on the way.
	expect(await shownWhileClosing()).not.toContain("Export video");
	await expect(aspectRatio).toContainText("16:9 · Widescreen");

	// Saving failed and the user closes the error.
	await page.evaluate(() => {
		window.electronAPI.saveExportedVideo = async () => ({
			success: false,
			message: "The disk is full.",
		});
	});
	await openSheet(page);
	await choice(sheet, "Where is this video going?", "Reels, Shorts, TikTok").click();
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	await expect(sheet.getByText("The disk is full.")).toBeVisible({ timeout: 45000 });
	await expect(sheet.getByRole("button", { name: "Save again", exact: true })).toBeVisible();
	await expect(sheet.getByRole("button", { name: "Copy error", exact: true })).toBeVisible();
	// The error's own Close button (the corner X has no text).
	shownWhileClosing = await recordSheetButtonsUntilClosed(page);
	await sheet
		.getByRole("button", { name: "Close", exact: true })
		.filter({ hasText: "Close" })
		.click();
	await expect(sheet).toHaveCount(0);
	expect(await shownWhileClosing()).not.toContain("Export video");
	await expect(aspectRatio).toContainText("16:9 · Widescreen");
});
