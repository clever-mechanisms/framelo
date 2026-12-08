import { dismissPermissionsOnboarding, expect, importVideo, test, timelineClips } from "./fixtures";

test("an imported video opens in the editor and plays in the preview", async ({
	launch,
	profile,
}) => {
	const video = await profile.addMedia("clip-4s-720p.mp4", "Product demo.mp4");
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);

	await importVideo(app, editor, video);

	// The header shows the clip's length and size, and the timeline holds the whole clip.
	await expect(editor.getByRole("banner")).toContainText("0:04 · 1280 × 720");
	await expect(timelineClips(editor)).toHaveCount(1);
	await expect(timelineClips(editor).first()).toHaveAccessibleName("Clip · 0:00.0–0:04.0");

	// The preview decodes the first frame...
	const preview = editor.locator("video").first();
	await expect
		.poll(() => preview.evaluate((element: HTMLVideoElement) => element.readyState))
		.toBeGreaterThanOrEqual(2);

	// ...and plays: the playhead moves until it is paused again (audio is muted for the run).
	const playhead = editor.getByRole("button", { name: /^Playhead / });
	await expect(playhead).toHaveAccessibleName("Playhead 0:00.0");
	await editor.getByRole("button", { name: "Play", exact: true }).click();
	await expect(editor.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await expect
		.poll(() => preview.evaluate((element: HTMLVideoElement) => element.currentTime))
		.toBeGreaterThan(1);
	await editor.getByRole("button", { name: "Pause", exact: true }).click();
	await expect(editor.getByRole("button", { name: "Play", exact: true })).toBeVisible();
	await expect(playhead).not.toHaveAccessibleName("Playhead 0:00.0");
});
