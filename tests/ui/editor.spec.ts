import { installDesktopBridge } from "./bridge";
import { expect, test } from "./test";

test("editor loads video, switches tools and edits export options", async ({ page }) => {
	test.setTimeout(120000);
	const errors: string[] = [];
	page.on("pageerror", (e) => {
		errors.push(e.message);
	});
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("navigation", { name: "Editor tools" })).toBeVisible({
		timeout: 20000,
	});
	await expect(page.getByRole("slider", { name: "Blur", exact: true })).toBeVisible();
	await expect
		.poll(() =>
			page
				.locator("video")
				.evaluateAll((videos) =>
					videos.some((video) => (video as HTMLVideoElement).readyState >= 2),
				),
		)
		.toBe(true);
	await page.screenshot({
		path: "test-results/editor-scene-light.png",
		fullPage: true,
		animations: "disabled",
	});
	const inspectorWidth = (await page.locator("aside").boundingBox())?.width;
	await page.getByRole("row", { name: "Color", exact: true }).click();
	await expect(page.getByRole("button", { name: "Custom color", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Custom color", exact: true }).click();
	await expect(page.getByRole("dialog", { name: "Custom color", exact: true })).toBeVisible();
	await page.keyboard.press("Escape");
	for (const tab of ["Zoom", "Cursor", "Camera", "Captions", "Audio"]) {
		await page.getByRole("radio", { name: tab, exact: true }).click();
		await expect(page.getByRole("radio", { name: tab, exact: true })).toBeChecked();
	}
	// App preferences (theme, language) are not part of the editor inspector anymore.
	await expect(page.getByRole("radio", { name: "Settings", exact: true })).toHaveCount(0);
	await expect(page.locator("aside").getByText("Appearance", { exact: true })).toHaveCount(0);
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(page.locator("html")).toHaveClass(/dark/);
	await page.screenshot({
		path: "test-results/editor-dark.png",
		fullPage: true,
		animations: "disabled",
	});
	await page.emulateMedia({ colorScheme: "light" });
	await expect(page.locator("html")).not.toHaveClass(/dark/);
	await page.getByRole("radio", { name: "Look", exact: true }).click();
	await page.getByRole("button", { name: "Export", exact: true }).click();
	await expect(page.getByRole("grid", { name: "Quality", exact: true })).toBeVisible();
	const format = page.getByRole("grid", { name: "Format", exact: true });
	await expect(format.getByRole("row", { name: "MP4 video", exact: true })).toBeVisible();
	await expect(format.getByRole("row", { name: "GIF", exact: true })).toBeVisible();
	await page.screenshot({
		path: "test-results/editor-export-light.png",
		fullPage: true,
		animations: "disabled",
	});
	await page.keyboard.press("Escape");
	await expect(page.getByRole("grid", { name: "Quality", exact: true })).toHaveCount(0);
	await page.screenshot({
		path: "test-results/editor-light.png",
		fullPage: true,
		animations: "disabled",
	});
	await page.getByRole("button", { name: "Library", exact: true }).click();
	await expect(
		page.getByRole("dialog", { name: "Projects dashboard", exact: true }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	// Crop and aspect ratio live in the Look tab's Canvas group (not above the preview).
	await expect(page.getByRole("button", { name: "Crop Video", exact: true })).toHaveCount(0);
	await page.getByRole("radio", { name: "Look", exact: true }).click();
	await page.getByRole("button", { name: "Crop recording…", exact: true }).click();
	await expect(page.getByRole("dialog", { name: "Crop recording", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Done", exact: true }).click();
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await aspectRatio.click();
	await page.getByRole("option", { name: /^1:1/ }).click();
	await expect(aspectRatio).toContainText("1:1");
	await expect(page.getByRole("button", { name: "Open presets", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "Add layer", exact: true }).click();
	await page.getByRole("menuitem", { name: "Text and shapes", exact: true }).click();
	await expect
		.poll(async () => (await page.locator("aside").boundingBox())?.width)
		.toBe(inspectorWidth);
	const bold = page.getByRole("button", { name: "Toggle bold", exact: false });
	await expect(bold).toHaveAttribute("aria-pressed", "true");
	await bold.click();
	await expect(bold).toHaveAttribute("aria-pressed", "false");
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(bold).toHaveAttribute("aria-pressed", "true");
	const annotationBlock = page.locator('[data-variant="annotation"] .timeline-block');
	await expect(annotationBlock).toBeVisible();
	const blockBounds = (await annotationBlock.boundingBox())!;
	expect(blockBounds.y + blockBounds.height).toBeLessThan(page.viewportSize()!.height - 12);
	await page.screenshot({
		path: "test-results/editor-annotation.png",
		fullPage: true,
		animations: "disabled",
	});
	expect(errors).toEqual([]);
});
test("recorder opens device and countdown popovers and the library", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => {
		errors.push(e.message);
	});
	await installDesktopBridge(page);
	await page.goto("/?windowType=hud-overlay");
	await expect(page.getByRole("button", { name: "Record", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Countdown delay", exact: false }).click();
	await page.getByRole("button", { name: "5s", exact: true }).click();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Countdown delay: 5s" })).toBeVisible();
	for (const pill of [/^Microphone: /, /^Camera: /]) {
		await page.getByRole("button", { name: pill }).click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);
	}
	// "What to record" offers the screen and a window; Home now lives in the More menu.
	await expect(
		page
			.getByRole("group", { name: "What to record" })
			.getByRole("button", { name: "Screen 1 (Primary)", pressed: true }),
	).toBeEnabled();
	await expect(page.getByRole("button", { name: "Home", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "More", exact: true }).click();
	await page.getByRole("button", { name: "Library", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-dashboard-opened", "true");

	expect(errors).toEqual([]);
});
