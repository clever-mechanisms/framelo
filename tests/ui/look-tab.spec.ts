import { installDesktopBridge } from "./bridge";
import { expect, test } from "./test";

test("saved looks apply in one click and stay selected until a setting changes", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("radio", { name: "Look", exact: true })).toBeChecked({
		timeout: 20000,
	});
	const looks = page.getByRole("group", { name: "Saved looks", exact: true });
	for (const name of ["Clean", "Dusk", "Sand", "Moss", "Midnight", "No background"]) {
		await expect(looks.getByRole("button", { name, exact: true })).toHaveAttribute(
			"aria-pressed",
			"false",
		);
	}

	// One click sets background, frame, cursor and motion.
	const dusk = looks.getByRole("button", { name: "Dusk", exact: true });
	await dusk.click();
	await expect(dusk).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("row", { name: "Color", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.getByRole("slider", { name: "Padding", exact: true })).toHaveValue("14");
	await expect(page.getByRole("slider", { name: "Shadow", exact: true })).toHaveValue("0.8");
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	await page.getByRole("radio", { name: "Look", exact: true }).click();
	await expect(dusk).toHaveAttribute("aria-pressed", "true");

	// Changing a setting the look controls clears the selection.
	const shadow = page.getByRole("slider", { name: "Shadow", exact: true });
	await shadow.focus();
	await page.keyboard.press("ArrowLeft");
	await expect(dusk).toHaveAttribute("aria-pressed", "false");

	// "No background" fits the canvas to the recording.
	await looks.getByRole("button", { name: "No background", exact: true }).click();
	await expect(
		page.getByRole("switch", { name: "Transparent background", exact: true }),
	).toBeChecked();
	await expect(page.locator("aside").getByRole("button", { name: /Aspect ratio/ })).toContainText(
		"Match recording",
	);

	// The current settings can be saved as a look, reapplied and deleted.
	await page.getByRole("button", { name: "Save current", exact: true }).click();
	const saveLook = page.getByRole("dialog", { name: "Save current look", exact: true });
	await saveLook.getByRole("textbox", { name: "Look name" }).fill("Docs");
	await saveLook.getByRole("button", { name: "Save", exact: true }).click();
	await expect(saveLook).toHaveCount(0);
	const docs = looks.getByRole("button", { name: "Docs", exact: true });
	await expect(docs).toHaveAttribute("aria-pressed", "true");
	await looks.getByRole("button", { name: "Sand", exact: true }).click();
	await expect(docs).toHaveAttribute("aria-pressed", "false");
	await docs.click();
	await expect(docs).toHaveAttribute("aria-pressed", "true");
	await expect(
		page.getByRole("switch", { name: "Transparent background", exact: true }),
	).toBeChecked();
	await looks.getByRole("button", { name: "Delete look Docs", exact: true }).click();
	await expect(docs).toHaveCount(0);
});

test("canvas group owns aspect ratio, crop and transparent background", async ({ page }) => {
	// A short window: the crop dialog's sliders and Done must still be on screen.
	await page.setViewportSize({ width: 1100, height: 760 });
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("radio", { name: "Look", exact: true })).toBeChecked({
		timeout: 20000,
	});
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await expect(aspectRatio).toContainText("16:9 · Widescreen");
	await aspectRatio.click();
	await page.getByRole("option", { name: "9:16 · Vertical", exact: true }).click();
	await expect(aspectRatio).toContainText("9:16 · Vertical");

	const cropRow = page.locator("[data-look-crop-row]");
	await expect(cropRow).toContainText("Not cropped");
	await cropRow.getByRole("button", { name: "Crop recording…", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Crop recording", exact: true });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeInViewport({
		ratio: 1,
	});
	await expect(dialog.getByRole("heading", { name: "Crop recording" })).toBeInViewport({
		ratio: 1,
	});
	const top = dialog.getByRole("slider", { name: "Top", exact: true });
	await top.focus();
	for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
	await expect(top).toHaveValue("10");
	await dialog.getByRole("button", { name: "Done", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await expect(cropRow).toContainText("100% × 90% of the recording");
	await cropRow.getByRole("button", { name: "Reset crop", exact: true }).click();
	await expect(cropRow).toContainText("Not cropped");

	// The preview toolbar no longer has its own aspect ratio or crop buttons.
	await expect(page.getByRole("button", { name: "Crop Video", exact: true })).toHaveCount(0);

	const transparent = page.getByRole("switch", { name: "Transparent background", exact: true });
	await transparent.focus();
	await page.keyboard.press("Space");
	await expect(transparent).toBeChecked();
	await expect(aspectRatio).toContainText("Match recording");
	await page.keyboard.press("Space");
	await expect(aspectRatio).toContainText("9:16 · Vertical");
});

test("header shows the library, project status and a project menu", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		window.electronAPI.saveProjectFileNamed = async (_data, name) => ({
			success: true,
			path: `/projects/${name}.framelo`,
		});
	});
	await page.goto("/?windowType=editor");
	const library = page.getByRole("button", { name: "Library", exact: true });
	await expect(library).toBeVisible({ timeout: 20000 });
	await expect(page.locator("[data-editor-header-status]")).toContainText(/Saved|Unsaved/);
	await expect(page.locator("[data-editor-header-status]")).toContainText(/\d+:\d\d/);

	// The Recordings button stays put when the save state changes.
	const clips = page.getByRole("button", { name: "Recordings", exact: true });
	await expect(page.locator("[data-editor-header-status]")).toContainText("Saved");
	const savedX = (await clips.boundingBox())!.x;
	const shadow = page.getByRole("slider", { name: "Shadow", exact: true });
	await shadow.focus();
	await page.keyboard.press("ArrowLeft");
	await expect(page.locator("[data-editor-header-status]")).toContainText("Unsaved changes");
	expect((await clips.boundingBox())!.x).toBeCloseTo(savedX, 0);

	await page.getByRole("button", { name: "Project menu", exact: true }).click();
	await expect(page.getByRole("menuitem", { name: /Save project/ })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: /Save as…/ })).toBeVisible();
	await expect(page.getByRole("menuitem", { name: /Open project…/ })).toBeVisible();
	await page.getByRole("menuitem", { name: /Rename…/ }).click();
	const input = page.getByRole("textbox", { name: "Project name", exact: true });
	await expect(input).toBeFocused();
	await input.fill("Menu rename");
	await page.keyboard.press("Enter");
	await expect(page.getByRole("button", { name: "Rename project" })).toContainText("Menu rename");

	await library.click();
	await expect(
		page.getByRole("dialog", { name: "Projects dashboard", exact: true }),
	).toBeVisible();
});
