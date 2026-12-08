import type { CursorTelemetryPoint } from "../../src/lib/scene/model/cursor";
import { openEditor, seekToFraction, toggleSwitch } from "./support/preview-editor";
import { compareShots, expectPreviewChange, settledShot } from "./support/preview-pixels";
import { expect, type Page, test } from "./test";

/** The cursor sweeps left to right over the first 2 s, then rests on the right. */
async function openWithCursorSweep(page: Page) {
	await openEditor(page, () => {
		const samples: CursorTelemetryPoint[] = [
			// A click first: the loop starts with the cursor type after it.
			{ timeMs: 0, cx: 0.15, cy: 0.5, cursorType: "pointer", interactionType: "click" },
		];
		for (let timeMs = 100; timeMs <= 2000; timeMs += 100) {
			samples.push({
				timeMs,
				cx: 0.15 + (0.7 * timeMs) / 2000,
				cy: 0.5,
				cursorType: "arrow",
			});
		}
		for (let timeMs = 2100; timeMs <= 6000; timeMs += 100) {
			samples.push({ timeMs, cx: 0.85, cy: 0.5, cursorType: "arrow" });
		}
		window.electronAPI.getCursorTelemetry = async () => ({ success: true, samples });
	});
}

test("returning the cursor to its start brings it back from the right by the end", async ({
	page,
}) => {
	await openWithCursorSweep(page);
	await page.getByRole("radio", { name: "Cursor", exact: true }).click();
	const aside = page.locator("aside");
	const hold = aside.getByRole("slider", { name: "Hold still at the end", exact: true });
	await expect(hold).toBeVisible();
	await seekToFraction(page, 0.99);
	const resting = await settledShot(page);

	await toggleSwitch(page, "Return to start position at the end");
	// Looping replaces holding still at the end.
	await expect(hold).toHaveCount(0);
	const looped = await expectPreviewChange(page, resting);
	const changed = (await compareShots(page, resting, looped)).columns;
	// The cursor left the right side and shows up on the left instead.
	expect(changed.some((column) => column >= 0.1 && column <= 0.25)).toBe(true);
	expect(changed.some((column) => column >= 0.75 && column <= 0.9)).toBe(true);
	expect(changed.every((column) => column < 0.3 || column > 0.7)).toBe(true);

	await toggleSwitch(page, "Return to start position at the end");
	await expect(hold).toBeVisible();
	await expect
		.poll(async () => (await compareShots(page, resting, await settledShot(page))).share)
		.toBe(0);
});
