import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

async function openEditor(page: Page) {
	await installDesktopBridge(page, "filmstrip.mp4");
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: 20000,
	});
}

test("camera tab sets shape, corner and behavior in plain words", async ({ page }) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	const aside = page.locator("aside");
	await expect(aside.getByRole("switch", { name: "Show camera", exact: true })).toBeVisible();
	await expect(aside.getByText("No camera footage", { exact: true })).toBeVisible();

	// Shape buttons map onto the exact roundness kept in the fine-tune.
	const shape = aside.getByRole("grid", { name: "Shape" });
	const roundness = aside.getByRole("slider", { name: "Roundness", exact: true });
	await expect(roundness).toBeHidden();
	await aside.getByRole("button", { name: "Crop and custom size", exact: true }).click();
	await expect(shape.getByRole("row", { name: "Circle" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await shape.getByRole("row", { name: "Square" }).click();
	await expect(roundness).toHaveValue("0");
	await shape.getByRole("row", { name: "Rounded" }).click();
	await expect(roundness).toHaveValue("10");

	// Size keeps the proportions; width and height stay adjustable on their own.
	const size = aside.getByRole("slider", { name: "Size", exact: true });
	await size.focus();
	await page.keyboard.press("ArrowRight");
	await expect(size).toHaveValue("41");
	await expect(aside.getByRole("slider", { name: "Width", exact: true })).toHaveValue("41");
	await expect(aside.getByRole("slider", { name: "Height", exact: true })).toHaveValue("41");

	// The corner picker names every spot.
	const corner = aside.getByRole("grid", { name: "Camera position" });
	await expect(corner.getByRole("row")).toHaveCount(9);
	await corner.getByRole("row", { name: "Top left" }).click();
	await expect(corner.getByRole("row", { name: "Top left" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(aside.getByRole("switch", { name: "Mirror", exact: true })).toBeChecked();
	await expect(
		aside.getByRole("switch", { name: "Shrink while zoomed in", exact: true }),
	).toBeChecked();

	// Reset restores the style and keeps the camera's on/off state.
	// With no footage there is nothing to crop, so the crop shows its empty state and no
	// "Reset crop"; the header Reset is the only plain "Reset".
	await expect(aside.locator("[data-webcam-crop-empty]")).toContainText(
		"Add a camera recording to crop it.",
	);
	await expect(aside.getByRole("button", { name: "Reset crop", exact: true })).toHaveCount(0);
	await aside.getByRole("button", { name: "Reset", exact: true }).click();
	await expect(shape.getByRole("row", { name: "Circle" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(corner.getByRole("row", { name: "Bottom right" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
});

test("captions tab explains the speech model and edits the text style", async ({ page }) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Captions", exact: true }).click();
	const aside = page.locator("aside");
	await expect(aside.getByRole("switch", { name: "Show captions", exact: true })).toBeVisible();
	// Without a speech model the first step is downloading it.
	await expect(
		aside.getByRole("button", { name: "Download speech model", exact: true }),
	).toBeVisible();
	await expect(aside.getByRole("button", { name: "Generate captions", exact: true })).toHaveCount(
		0,
	);
	await expect(aside.getByRole("status").first()).toContainText("Download the speech model");

	// The font picker is named "<current font> Font".
	await expect(aside.getByRole("button", { name: "Default Font", exact: true })).toBeVisible();
	// "Add Google Font" is the last entry of the font menu and opens its dialog.
	await aside.getByRole("button", { name: "Default Font", exact: true }).click();
	await page.getByRole("option", { name: "Add Google Font", exact: true }).click();
	const addFont = page.getByRole("dialog", { name: "Add a Google font" });
	await expect(addFont).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(addFont).toHaveCount(0);
	await expect(aside.getByRole("button", { name: "Default Font", exact: true })).toBeVisible();
	const animation = aside.getByRole("grid", { name: "Caption animation" });
	await expect(animation.getByRole("row")).toHaveText(["None", "Fade", "Rise", "Pop"]);
	await animation.getByRole("row", { name: "Pop" }).click();
	await expect(animation.getByRole("row", { name: "Pop" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(aside.getByRole("slider", { name: "Lines", exact: true })).toBeHidden();
	await aside.getByRole("button", { name: "Fine-tune layout", exact: true }).click();
	await expect(aside.getByRole("slider", { name: "Lines", exact: true })).toBeVisible();

	// The header switch carries a visible "Show" label, set apart from Reset; the label turns it on.
	const header = aside.locator("header").first();
	await header.getByText("Show", { exact: true }).click();
	await expect(header.getByRole("switch", { name: "Show captions", exact: true })).toBeChecked();

	// A caption opens with a breadcrumb back to Captions and its own Delete button.
	await page
		.locator("[data-caption-add-target]")
		.first()
		.click({ position: { x: 100, y: 8 } });
	await page.getByRole("textbox", { name: "Text", exact: true }).fill("Hello there");
	await page.keyboard.press("Enter");
	await expect(
		aside.getByRole("button", { name: "Split at playhead", exact: true }),
	).toBeVisible();
	await expect(
		aside.getByRole("button", { name: "Merge with next", exact: true }),
	).toBeDisabled();
	await aside.getByRole("button", { name: "Delete caption", exact: true }).click();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(0);
	await expect(aside.getByRole("status").first()).toContainText("Download the speech model");
});

test("audio tab lists added files and opens one in its panel", async ({ page }) => {
	// An init script survives dev-server reloads, unlike page.evaluate.
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.openAudioFilePicker = async () => ({
			success: true,
			path: `${location.origin}/tests/ui/fixtures/filmstrip.mp4`,
		});
	});
	await openEditor(page);
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	const aside = page.locator("aside");
	await expect(
		aside.getByText("This video has no recorded sound.", { exact: true }),
	).toBeVisible();
	await expect(aside.getByText(/No music or sounds yet/)).toBeVisible();

	await aside.getByRole("button", { name: "Add audio file", exact: true }).click();
	await expect(page.locator('[data-variant="audio"]')).toHaveCount(1);
	// Adding a file selects it: the breadcrumb leads back to the Audio tab.
	await expect(aside.getByRole("navigation", { name: "Inspector breadcrumb" })).toContainText(
		"filmstrip.mp4",
	);
	await expect(
		aside.getByRole("switch", { name: "Even out loudness", exact: true }),
	).toBeVisible();
	await aside.getByRole("button", { name: "Back to Audio", exact: true }).click();

	const list = aside.getByRole("list", { name: "Music and sounds" });
	await expect(list.getByRole("button")).toHaveCount(1);
	await expect(list.getByRole("button")).toContainText("filmstrip.mp4");
	await expect(list.getByRole("button")).toContainText("100%");
	await list.getByRole("button").click();
	await expect(aside.getByRole("button", { name: "Delete audio", exact: true })).toBeVisible();
	await aside.getByRole("button", { name: "Delete audio", exact: true }).click();
	await expect(page.locator('[data-variant="audio"]')).toHaveCount(0);
});

test("clip panel describes its speed and sound", async ({ page }) => {
	await openEditor(page);
	await page.locator('[data-variant="clip"]').click({ position: { x: 100, y: 20 } });
	const aside = page.locator("aside");
	await expect(aside.getByText("Plays at normal speed.", { exact: true })).toBeVisible();
	const speed = aside.getByRole("slider", { name: "Speed", exact: true });
	await speed.focus();
	await page.keyboard.press("ArrowRight");
	await expect(aside.getByText("Plays 1.25× faster than it was recorded.")).toBeVisible();
	await expect(aside.getByRole("switch", { name: "Mute clip", exact: true })).toBeVisible();
	await expect(aside.getByRole("button", { name: "Delete clip", exact: true })).toBeVisible();
});
