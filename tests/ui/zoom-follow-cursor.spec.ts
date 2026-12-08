import type { CursorTelemetryPoint } from "../../src/lib/scene/model/cursor";
import { openEditor, seekToFraction, toggleSwitch } from "./support/preview-editor";
import { compareShots, expectPreviewMatch, settledShot } from "./support/preview-pixels";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 60000 });

/** The cursor sweeps from the left edge to the right edge over the whole video. */
async function openWithSweep(page: Page) {
	await openEditor(page, () => {
		const samples: CursorTelemetryPoint[] = [];
		for (let timeMs = 0; timeMs <= 6000; timeMs += 50) {
			samples.push({ timeMs, cx: 0.05 + (0.9 * timeMs) / 6000, cy: 0.5 });
		}
		window.electronAPI.getCursorTelemetry = async () => ({ success: true, samples });
	});
}

const differs = async (page: Page, a: Buffer, b: Buffer) =>
	(await compareShots(page, a, b)).share > 0.02;

test("a zoom follows the cursor across the frame, unlike a fixed spot or the classic zoom", async ({
	page,
}) => {
	await openWithSweep(page);
	const aside = page.locator("aside");
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	const zoom = page.locator('[data-timeline-item][data-variant="zoom"]');
	await expect(zoom).toHaveCount(1);
	const where = aside.getByRole("grid", { name: "Where to look", exact: true });
	await expect(where.getByRole("row", { name: "Follow the cursor" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// Late in the zoom the cursor is well right of centre.
	const end = Number(await zoom.getAttribute("data-end-ms"));
	const late = (end - 300) / 6000;
	await seekToFraction(page, late);
	const following = await settledShot(page);

	await zoom.click();
	await where.getByRole("row", { name: "Fixed spot", exact: true }).click();
	await expect.poll(async () => differs(page, following, await settledShot(page))).toBe(true);
	const fixed = await settledShot(page);

	// A deeper zoom on the fixed spot crops further in.
	const levels = aside.getByRole("grid", { name: "Zoom level" });
	const unselected = levels.locator('[role="row"]:not([aria-selected="true"])').last();
	await unselected.click();
	await expect.poll(async () => differs(page, fixed, await settledShot(page))).toBe(true);

	// Back to following, then the classic animation stops following the cursor.
	await where.getByRole("row", { name: "Follow the cursor" }).click();
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	const followingDeeper = await settledShot(page);
	await aside.getByRole("button", { name: "Fine-tune timing", exact: true }).click();
	await toggleSwitch(page, "Classic animation");
	await expect
		.poll(async () => differs(page, followingDeeper, await settledShot(page)))
		.toBe(true);
	await toggleSwitch(page, "Classic animation");
	await expectPreviewMatch(page, followingDeeper);
});
