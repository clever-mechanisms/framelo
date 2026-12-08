import { installDesktopBridge } from "./bridge";
import { expect, type Page, test } from "./test";

async function openEditor(page: Page) {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("radio", { name: "Look", exact: true })).toBeChecked({
		timeout: 20000,
	});
}

/** Clicks a HeroUI switch the way a person does: on its visible track. */
async function toggle(page: Page, name: string) {
	await page
		.locator('aside [data-slot="switch"]')
		.filter({ has: page.getByRole("switch", { name, exact: true }) })
		.locator('[data-slot="switch-control"]')
		.click();
}

async function addZoomAtPlayhead(page: Page) {
	await page
		.getByRole("button", { name: /^Add zoom/i })
		.first()
		.click();
}

test("zoom tab lists the video's zooms, sets zoom motion and opens a zoom", async ({ page }) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	const inspector = page.locator("aside");

	// Adding zooms happens here too; without cursor data the suggestion explains why.
	await expect(inspector.getByText("Zooms in this video · 0", { exact: true })).toBeVisible();
	await inspector.getByRole("button", { name: "Suggest zooms from cursor", exact: true }).click();
	await expect(page.getByText("No cursor movement in this video")).toBeVisible();
	await expect(
		inspector.getByRole("switch", {
			name: "Add zooms to new recordings automatically",
			exact: true,
		}),
	).toBeChecked();

	// Zoom motion: Focused by default; Custom keeps the values and reveals the timing.
	const motion = inspector.getByRole("grid", { name: "Zoom motion", exact: true });
	const focused = motion.getByRole("row", { name: "Focused", exact: true });
	const custom = motion.getByRole("row", { name: "Custom", exact: true });
	await expect(focused).toHaveAttribute("aria-selected", "true");
	const zoomIn = inspector.getByRole("slider", { name: "Zoom in duration", exact: true });
	await expect(zoomIn).toBeHidden();
	await custom.click();
	await expect(custom).toHaveAttribute("aria-selected", "true");
	await expect(zoomIn).toBeVisible();
	await expect(zoomIn).toHaveValue("200");
	await zoomIn.focus();
	await page.keyboard.press("ArrowRight");
	await expect(zoomIn).toHaveValue("210");
	await expect(custom).toHaveAttribute("aria-selected", "true");
	await focused.click();
	await expect(focused).toHaveAttribute("aria-selected", "true");
	await expect(zoomIn).toHaveValue("200");
	await expect(
		inspector.getByRole("switch", { name: "Classic animation", exact: true }),
	).toBeVisible();

	const glide = inspector.getByRole("switch", { name: "Glide between nearby zooms" });
	await expect(glide).toBeChecked();
	const blur = inspector.getByRole("switch", { name: "Motion blur", exact: true });
	await expect(blur).toBeChecked();
	await toggle(page, "Motion blur");
	await expect(blur).not.toBeChecked();

	// The list selects a zoom exactly like the timeline does.
	// A new zoom opens selected; going back lists it.
	await addZoomAtPlayhead(page);
	await page.getByRole("button", { name: "Back to Zoom", exact: true }).click();
	await expect(inspector.getByText("Zooms in this video · 1", { exact: true })).toBeVisible();
	await inspector.getByRole("button", { name: /^Zoom 1\b/ }).click();
	const breadcrumb = page.getByRole("navigation", { name: "Inspector breadcrumb" });
	await expect(breadcrumb).toContainText("Zoom 1");
	await expect(inspector.getByRole("grid", { name: "Zoom level" })).toBeVisible();
	const where = inspector.getByRole("grid", { name: "Where to look", exact: true });
	await expect(where.getByRole("row", { name: "Follow the cursor" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await where.getByRole("row", { name: "Fixed spot", exact: true }).click();
	await expect(
		inspector.getByText("Drag the target on the preview to pick the spot."),
	).toBeVisible();

	// The motion row leads back to the video's zoom motion setting.
	await inspector.getByRole("button", { name: "Change zoom motion (Focused)" }).click();
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toHaveCount(0);
	await expect(motion).toBeVisible();

	// With classic animation on, the selected zoom holds its spot and names the classic motion.
	await inspector.getByRole("button", { name: "Fine-tune timing", exact: true }).click();
	await toggle(page, "Classic animation");
	await expect(
		inspector.getByRole("switch", { name: "Classic animation", exact: true }),
	).toBeChecked();
	await inspector.getByRole("button", { name: /^Zoom 1\b/ }).click();
	await where.getByRole("row", { name: "Follow the cursor" }).click();
	await expect(
		inspector.getByText(/^Classic animation is on, so this zoom stays on its spot\./),
	).toBeVisible();
	await expect(
		inspector.getByRole("button", { name: "Change zoom motion (Classic animation)" }),
	).toBeVisible();
});

test("cursor tab groups style, clicks and movement with fine-tune extras", async ({ page }) => {
	await openEditor(page);
	await page.getByRole("radio", { name: "Cursor", exact: true }).click();
	const inspector = page.locator("aside");
	const styles = inspector.getByRole("grid", { name: "Cursor style", exact: true });

	// Common styles first; the rest behind "More styles".
	await expect(styles.getByRole("row", { name: "macOS", exact: true })).toBeVisible();
	await expect(styles.getByRole("row", { name: "Minimal", exact: true })).toHaveCount(0);
	await inspector.getByRole("button", { name: "More styles", exact: true }).click();
	await styles.getByRole("row", { name: "Minimal", exact: true }).click();
	await expect(styles.getByRole("row", { name: "Minimal", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// A selected extra style keeps the extra styles open.
	await expect(inspector.getByRole("button", { name: "Fewer styles" })).toHaveCount(0);

	await expect(inspector.getByRole("slider", { name: "Size", exact: true })).toBeVisible();
	await expect(inspector.getByRole("slider", { name: "Smoothing", exact: true })).toBeVisible();

	// Clicks: a labeled effect picker and a bounce toggle; the rest in Fine-tune clicks.
	const effects = inspector.getByRole("grid", { name: "Click effect", exact: true });
	for (const name of ["No effect", "Ripple", "Spotlight", "Echo"]) {
		await expect(effects.getByRole("row", { name, exact: true })).toBeVisible();
	}
	await effects.getByRole("row", { name: "Ripple", exact: true }).click();
	await expect(effects.getByRole("row", { name: "Ripple", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	const bounce = inspector.getByRole("switch", { name: "Bounce on click", exact: true });
	const strength = inspector.getByRole("slider", { name: "Bounce strength", exact: true });
	await expect(strength).toBeHidden();
	await inspector.getByRole("button", { name: "Fine-tune clicks", exact: true }).click();
	await expect(strength).toBeVisible();
	await expect(
		inspector.getByRole("slider", { name: "Bounce speed", exact: true }),
	).toBeVisible();
	// Effect styling is only offered while there is an effect to style.
	const effectSize = inspector.getByRole("slider", { name: "Effect size", exact: true });
	const effectHint = inspector.getByText("Pick a click effect above to change", { exact: false });
	await expect(effectSize).toBeVisible();
	await expect(effectHint).toHaveCount(0);
	await effects.getByRole("row", { name: "No effect", exact: true }).click();
	await expect(effectSize).toHaveCount(0);
	await expect(inspector.getByRole("group", { name: "Effect color" })).toHaveCount(0);
	await expect(effectHint).toBeVisible();
	await expect(strength).toBeVisible();
	await effects.getByRole("row", { name: "Ripple", exact: true }).click();
	await expect(effectSize).toBeVisible();
	await expect(bounce).toBeChecked();
	await toggle(page, "Bounce on click");
	await expect(bounce).not.toBeChecked();
	await expect(strength).toHaveValue("0");
	await expect(inspector.getByRole("slider", { name: "Bounce speed", exact: true })).toHaveCount(
		0,
	);
	await toggle(page, "Bounce on click");
	await expect(bounce).toBeChecked();
	await expect(strength).not.toHaveValue("0");

	// Movement toggles are in the group; spring physics in Fine-tune physics.
	const cursorBlur = inspector.getByRole("switch", { name: "Motion blur", exact: true });
	await expect(cursorBlur).toBeChecked();
	await toggle(page, "Motion blur");
	await expect(cursorBlur).not.toBeChecked();
	await expect(inspector.getByRole("slider", { name: "Sway while moving" })).toBeVisible();
	await expect(
		inspector.getByRole("switch", { name: "Return to start position at the end" }),
	).toBeVisible();
	await inspector.getByRole("button", { name: "Fine-tune physics", exact: true }).click();
	for (const name of ["Stiffness", "Damping", "Mass"]) {
		await expect(inspector.getByRole("slider", { name, exact: true })).toBeVisible();
	}
});
