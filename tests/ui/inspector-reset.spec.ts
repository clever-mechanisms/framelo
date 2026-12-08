import { installDesktopBridge } from "./bridge";
import { expect, type Locator, type Page, test } from "./test";

// Tabs remount on every rail click while the editor keeps saving the current values as
// preferences; Reset must still return to the values the editing session started with.

async function openEditor(page: Page) {
	await installDesktopBridge(page, "filmstrip.mp4");
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: 20000,
	});
}

async function openTab(page: Page, name: string) {
	await page.getByRole("radio", { name, exact: true }).click();
	await expect(page.getByRole("radio", { name, exact: true })).toBeChecked();
}

async function nudge(page: Page, slider: Locator, presses: number) {
	await slider.focus();
	for (let i = 0; i < presses; i++) await page.keyboard.press("ArrowRight");
}

function headerReset(page: Page) {
	return page.locator("aside header").getByRole("button", { name: "Reset", exact: true });
}

test("Look tab Reset returns to the session defaults after switching tabs", async ({ page }) => {
	await openEditor(page);
	const padding = page.getByRole("slider", { name: "Padding", exact: true });
	const initialPadding = await padding.inputValue();

	await nudge(page, padding, 5);
	await expect(padding).not.toHaveValue(initialPadding);
	await openTab(page, "Audio");
	await openTab(page, "Look");
	await headerReset(page).click();
	await expect(padding).toHaveValue(initialPadding);

	// A look applied before a tab switch is undone by Reset too.
	const dusk = page
		.getByRole("group", { name: "Saved looks", exact: true })
		.getByRole("button", { name: "Dusk", exact: true });
	await dusk.click();
	await expect(dusk).toHaveAttribute("aria-pressed", "true");
	await openTab(page, "Camera");
	await openTab(page, "Look");
	await headerReset(page).click();
	await expect(dusk).toHaveAttribute("aria-pressed", "false");
	await expect(padding).toHaveValue(initialPadding);
});

test("Cursor, Zoom and Camera Reset survive tab switches and timeline selections", async ({
	page,
}) => {
	await openEditor(page);
	const aside = page.locator("aside");

	await openTab(page, "Cursor");
	const size = aside.getByRole("slider", { name: "Size", exact: true });
	const initialSize = await size.inputValue();
	await nudge(page, size, 1);
	await expect(size).not.toHaveValue(initialSize);
	await openTab(page, "Zoom");
	await openTab(page, "Cursor");
	await headerReset(page).click();
	await expect(size).toHaveValue(initialSize);

	// Zoom timing, with a timeline item opened (and closed) in between.
	await openTab(page, "Zoom");
	const motion = aside.getByRole("grid", { name: "Zoom motion", exact: true });
	await motion.getByRole("row", { name: "Custom", exact: true }).click();
	const zoomIn = aside.getByRole("slider", { name: "Zoom in duration", exact: true });
	const initialZoomIn = await zoomIn.inputValue();
	await nudge(page, zoomIn, 1);
	await expect(zoomIn).not.toHaveValue(initialZoomIn);
	await page
		.getByRole("button", { name: /^Add zoom/i })
		.first()
		.click();
	await aside.getByRole("button", { name: "Back to Zoom", exact: true }).click();
	await headerReset(page).click();
	await expect(motion.getByRole("row", { name: "Focused", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await motion.getByRole("row", { name: "Custom", exact: true }).click();
	await expect(zoomIn).toHaveValue(initialZoomIn);

	await openTab(page, "Camera");
	const shape = aside.getByRole("grid", { name: "Shape" });
	await shape.getByRole("row", { name: "Square" }).click();
	await openTab(page, "Captions");
	await openTab(page, "Camera");
	await expect(shape.getByRole("row", { name: "Square" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await headerReset(page).click();
	await expect(shape.getByRole("row", { name: "Circle" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
});
