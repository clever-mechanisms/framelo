import { dragBy, openEditor, stableBox } from "./support/preview-editor";
import { expect, type Locator, test } from "./test";

// Many short drags, each waiting for the frame to settle: slow on a busy machine.
test.describe.configure({ timeout: 60000 });

test("crop edges drag on the frame, stop at the frame and keep a minimum size", async ({
	page,
}) => {
	await openEditor(page);
	await page.getByRole("button", { name: "Crop recording…", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Crop recording", exact: true });
	const edge = (name: string) => dialog.locator(`[data-crop-edge="${name}"]`);
	const inset = (name: string) => dialog.getByRole("slider", { name, exact: true });
	await expect(edge("top")).toBeVisible();
	const frame = await stableBox(edge("top").locator(".."));

	await dragBy(page, edge("top"), 0, frame.height * 0.2);
	await expect(inset("Top")).toHaveValue("20");
	await dragBy(page, edge("bottom"), 0, -frame.height * 0.3);
	await expect(inset("Bottom")).toHaveValue("30");
	await dragBy(page, edge("left"), frame.width * 0.1, 0);
	await expect(inset("Left")).toHaveValue("10");
	await dragBy(page, edge("right"), -frame.width * 0.25, 0);
	await expect(inset("Right")).toHaveValue("25");

	// An edge can't cross the opposite one: at least 10% of the recording stays.
	// (The edge sliders stop at 50%, so read where the edges are drawn.)
	const drawnAt = (name: string, side: "top" | "left") =>
		edge(name).evaluate(
			(element, side) => Math.round(Number.parseFloat((element as HTMLElement).style[side])),
			side,
		);
	await dragBy(page, edge("top"), 0, frame.height);
	await expect.poll(() => drawnAt("top", "top")).toBe(60);
	await dragBy(page, edge("right"), -frame.width, 0);
	await expect.poll(() => drawnAt("right", "left")).toBe(20);
	// Nor leave the frame.
	await dragBy(page, edge("top"), 0, -frame.height);
	await expect(inset("Top")).toHaveValue("0");
	await dragBy(page, edge("left"), -frame.width, 0);
	await expect(inset("Left")).toHaveValue("0");
	await dragBy(page, edge("bottom"), 0, frame.height);
	await expect(inset("Bottom")).toHaveValue("0");
	await dragBy(page, edge("right"), frame.width, 0);
	await expect(inset("Right")).toHaveValue("0");

	await dragBy(page, edge("bottom"), 0, -frame.height * 0.5);
	await dialog.getByRole("button", { name: "Done", exact: true }).click();
	await expect(page.locator("[data-look-crop-row]")).toContainText("100% × 50% of the recording");
});

/** Where the zoom's focus box sits on the preview, as 0–1 fractions of its centre. */
async function focusCentre(overlay: Locator) {
	return overlay.evaluate((element) => {
		const indicator = element.querySelector<HTMLElement>(":scope > div.border-accent\\/80");
		const box = indicator!.getBoundingClientRect();
		const frame = element.getBoundingClientRect();
		return {
			x: (box.x + box.width / 2 - frame.x) / frame.width,
			y: (box.y + box.height / 2 - frame.y) / frame.height,
		};
	});
}

test("a fixed-spot zoom's focus follows a drag on the preview and stays inside it", async ({
	page,
}) => {
	await openEditor(page);
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	const aside = page.locator("aside");
	await aside
		.getByRole("grid", { name: "Where to look", exact: true })
		.getByRole("row", { name: "Fixed spot", exact: true })
		.click();
	await expect(aside.getByText("Drag the target on the preview to pick the spot.")).toBeVisible();
	const overlay = page.locator("[data-preview-overlay]");
	await expect(overlay).toHaveCSS("cursor", "crosshair");
	const frame = await stableBox(overlay);

	// Press near the top left, then drag towards the bottom right.
	await dragBy(page, overlay, frame.width * 0.3, frame.height * 0.3, {
		from: { x: frame.width * 0.3, y: frame.height * 0.3 },
	});
	const dropped = await focusCentre(overlay);
	expect(dropped.x).toBeGreaterThan(0.5);
	expect(dropped.y).toBeGreaterThan(0.5);
	// Dragged past the corner, the focus stays where the zoomed view still fits.
	await dragBy(page, overlay, -frame.width, -frame.height, {
		from: { x: frame.width * 0.5, y: frame.height * 0.5 },
	});
	const clamped = await focusCentre(overlay);
	expect(clamped.x).toBeGreaterThan(0);
	expect(clamped.x).toBeLessThan(0.5);
	expect(clamped.y).toBeLessThan(0.5);

	// Following the cursor again, the preview stops taking drags.
	await aside
		.getByRole("grid", { name: "Where to look", exact: true })
		.getByRole("row", { name: "Follow the cursor" })
		.click();
	await expect(overlay).toHaveCSS("pointer-events", "none");
});

test("a project saved with a custom aspect ratio opens with that frame", async ({ page }) => {
	await openEditor(page, () => {
		window.electronAPI.loadCurrentProjectFile = async () => ({
			success: true,
			path: "/projects/Wide.frame",
			project: {
				version: 2,
				videoPath: `${location.origin}/tests/ui/fixtures/filmstrip.mp4`,
				editor: { aspectRatio: "21:9" },
			},
		});
	});
	const aspectRatio = page.locator("aside").getByRole("button", { name: /Aspect ratio/ });
	await expect(aspectRatio).toContainText("Custom 21:9");
	const overlay = page.locator("[data-preview-overlay]");
	await expect
		.poll(async () => {
			const box = (await overlay.boundingBox())!;
			return Math.round((box.width / box.height) * 100) / 100;
		})
		.toBeCloseTo(21 / 9, 1);
	// A preset replaces it, and the custom ratio is no longer offered.
	await aspectRatio.click();
	await page.getByRole("option", { name: "1:1 · Square", exact: true }).click();
	await expect(aspectRatio).toContainText("1:1 · Square");
	await expect
		.poll(async () => {
			const box = (await overlay.boundingBox())!;
			return Math.round((box.width / box.height) * 100) / 100;
		})
		.toBeCloseTo(1, 1);
});
