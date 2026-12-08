import path from "node:path";
import {
	dismissPermissionsOnboarding,
	exists,
	expect,
	importVideo,
	probeVideo,
	test,
} from "./fixtures";

test("exporting writes a playable MP4 of the edit to the chosen file", async ({
	launch,
	profile,
}) => {
	test.setTimeout(180_000);
	const video = await profile.addMedia("clip-4s-720p.mp4");
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	await editor.getByRole("button", { name: "Export", exact: true }).click();
	const sheet = editor.getByRole("dialog", { name: "Export", exact: true });
	// The defaults for a 720p, 30 fps clip: MP4 at its own size and frame rate.
	await expect(sheet.getByRole("row", { name: "MP4 video" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(sheet).toContainText("Output 1280 × 720");
	await expect(sheet.getByRole("row", { name: "30 fps" })).toHaveAttribute(
		"aria-selected",
		"true",
	);

	// The save window opens when the file is ready; the test picks a path in its own folder.
	const output = path.join(profile.exportsDir, "Product demo.mp4");
	await app.stubSaveDialog(output);
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	await expect(sheet).toHaveCount(0, { timeout: 120_000 });

	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "h264", width: 1280, height: 720, hasAudio: false });
	expect(result.durationSec).toBeCloseTo(4, 1);
	expect(Math.abs(result.frames - 120)).toBeLessThanOrEqual(2);
});
