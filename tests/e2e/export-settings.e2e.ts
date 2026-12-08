import path from "node:path";
import {
	audioPeakDb,
	dismissPermissionsOnboarding,
	exists,
	expect,
	exportTo,
	importVideo,
	openExportSheet,
	pickExportChoice,
	probeVideo,
	test,
	writeClip,
	writeTone,
} from "./fixtures";

test.setTimeout(180_000);

test("a 1080p recording with sound exports as a smaller HEVC file at 720p and 24 fps", async ({
	launch,
	profile,
}) => {
	const video = path.join(profile.mediaDir, "Walkthrough.mp4");
	await writeClip(video, { seconds: 2, width: 1920, height: 1080, toneHz: 440 });
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	const sheet = await openExportSheet(editor);
	await expect(sheet).toContainText("Output 1920 × 1080");
	await pickExportChoice(sheet, "Resolution", "720p");
	await expect(sheet).toContainText("Output 1280 × 720");
	await pickExportChoice(sheet, "Smoothness", "24 fps");
	await pickExportChoice(sheet, "Quality", "Smaller");
	await sheet.getByRole("button", { name: "More options" }).click();
	await sheet.getByText("HEVC", { exact: true }).click();
	await expect(sheet.getByRole("radio", { name: /^HEVC/ })).toBeChecked();

	const output = path.join(profile.exportsDir, "Walkthrough.mp4");
	await exportTo(app, sheet, output);

	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "hevc", width: 1280, height: 720, hasAudio: true });
	expect(Math.abs(result.frames - 48)).toBeLessThanOrEqual(2);
	expect(await audioPeakDb(output)).toBeGreaterThan(-30);
});

test("a recording's microphone and system sidecars are mixed into the exported audio", async ({
	launch,
	profile,
}) => {
	const video = path.join(profile.mediaDir, "Interview.mp4");
	await writeClip(video, { seconds: 2 });
	await writeTone(path.join(profile.mediaDir, "Interview.system.m4a"), {
		seconds: 2,
		toneHz: 330,
	});
	await writeTone(path.join(profile.mediaDir, "Interview.mic.m4a"), { seconds: 2, toneHz: 660 });
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	const output = path.join(profile.exportsDir, "Interview.mp4");
	await exportTo(app, await openExportSheet(editor), output);

	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "h264", width: 1280, height: 720, hasAudio: true });
	expect(await audioPeakDb(output)).toBeGreaterThan(-30);
});

test("a GIF export loops the edit at the picked size and frame rate", async ({
	launch,
	profile,
}) => {
	const video = await profile.addMedia("clip-4s-720p.mp4");
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	const sheet = await openExportSheet(editor);
	await pickExportChoice(sheet, "Format", "GIF");
	await pickExportChoice(sheet, "Smoothness", "10 fps");
	await expect(sheet).toContainText("Output 1280 × 720");

	const output = path.join(profile.exportsDir, "Loop.gif");
	await exportTo(app, sheet, output);

	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "gif", width: 1280, height: 720, hasAudio: false });
	expect(Math.abs(result.frames - 40)).toBeLessThanOrEqual(2);
});

test("a cancelled export leaves no file behind and the next export runs to the end", async ({
	launch,
	profile,
}) => {
	// Long enough at 1440p and 60 fps that the export is still running when Cancel is pressed.
	const video = path.join(profile.mediaDir, "Long take.mp4");
	await writeClip(video, { seconds: 20, width: 2560, height: 1440, fps: 60 });
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	const sheet = await openExportSheet(editor);
	await pickExportChoice(sheet, "Smoothness", "60 fps");
	const cancelled = path.join(profile.exportsDir, "Cancelled.mp4");
	await app.stubSaveDialog(cancelled);
	await sheet.getByRole("button", { name: "Export video" }).click();
	await expect(sheet.getByText("Rendering your file.")).toBeVisible();
	await sheet.getByRole("button", { name: "Cancel" }).click();
	// Cancel closes the sheet.
	await expect(sheet).toHaveCount(0);
	expect(await exists(cancelled)).toBe(false);

	// Exporting again from the reopened sheet keeps the picked settings and finishes.
	const output = path.join(profile.exportsDir, "Second try.mp4");
	await exportTo(app, await openExportSheet(editor), output);
	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "h264", width: 2560, height: 1440 });
	expect(Math.abs(result.frames - 1200)).toBeLessThanOrEqual(2);
	expect(await exists(cancelled)).toBe(false);
});
