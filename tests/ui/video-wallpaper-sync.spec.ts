import { openEditor, playheadLabel, seekToFraction } from "./support/preview-editor";
import { expect, test } from "./test";

test("a video wallpaper follows the playhead while the editor is paused", async ({ page }) => {
	await openEditor(page);
	await page.evaluate(() => {
		window.electronAPI.openVideoFilePicker = async () => ({
			success: true,
			path: `${location.origin}/tests/ui/fixtures/preview.mp4`,
		});
	});
	await page.getByRole("row", { name: "Video", exact: true }).click();
	await page.getByRole("button", { name: "Add video wallpaper", exact: true }).click();
	await expect(page.getByRole("button", { name: "preview.mp4", exact: true })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	const wallpaper = page.locator('video[loop][src$="preview.mp4"]');
	await expect(wallpaper).toHaveCount(1);
	const state = () =>
		wallpaper.evaluate((video: HTMLVideoElement) => ({
			time: Math.round(video.currentTime * 10) / 10,
			paused: video.paused,
			muted: video.muted,
		}));
	await expect.poll(state).toEqual({ time: 0, paused: true, muted: true });

	for (const [fraction, label, time] of [
		[0.5, "Playhead 0:03.0", 3],
		[0.25, "Playhead 0:01.5", 1.5],
		[0, "Playhead 0:00.0", 0],
	] as const) {
		await seekToFraction(page, fraction);
		await expect.poll(() => playheadLabel(page)).toBe(label);
		await expect.poll(state).toEqual({ time, paused: true, muted: true });
	}
});
