import fs from "node:fs/promises";
import path from "node:path";
import {
	audioPeakDb,
	dismissPermissionsOnboarding,
	exists,
	expect,
	exportTo,
	openExportSheet,
	probeVideo,
	test,
	timelineClips,
	writeClip,
	writeTone,
} from "./fixtures";
import type { FrameloProfile } from "./support/profile";
import { annotation, RED_PIXEL_PNG, writeKeystrokes, writeProject } from "./support/projects";

test.setTimeout(240_000);

/**
 * A finished edit of a 4 s recording with sound: a video wallpaper, a zoom with motion blur, a
 * 2× clip, a muted clip, cuts, every kind of annotation, captions, the keystroke overlay, a webcam and a
 * music track.
 */
async function writePolishedProject(profile: FrameloProfile): Promise<string> {
	const video = path.join(profile.mediaDir, "Release notes.mp4");
	const webcam = path.join(profile.mediaDir, "Release notes webcam.mp4");
	const music = path.join(profile.mediaDir, "Music.m4a");
	await writeClip(video, { seconds: 4, toneHz: 440 });
	await writeClip(webcam, { seconds: 4, width: 640, height: 480 });
	await writeTone(music, { seconds: 4, toneHz: 220 });
	await writeKeystrokes(video, [
		{ timeMs: 500, code: "KeyK", key: "k" },
		{ timeMs: 1500, code: "KeyS", key: "s" },
	]);
	return writeProject(path.join(profile.mediaDir, "Release notes.frame"), video, {
		wallpaper: "/wallpapers/wispysky.mp4",
		padding: 12,
		zoomMotionBlur: 1,
		zoomRegions: [
			{ id: "zoom-1", startMs: 300, endMs: 1800, depth: 3, focus: { cx: 0.3, cy: 0.4 } },
		],
		// 0–1.5 s as recorded, 1.5–3 s at 2×, then 3.2–3.7 s muted; the rest is cut.
		clipRegions: [
			{ id: "clip-1", startMs: 0, endMs: 1500, sourceStartMs: 0, speed: 1 },
			{ id: "clip-2", startMs: 1500, endMs: 2250, sourceStartMs: 1500, speed: 2 },
			{
				id: "clip-3",
				startMs: 2250,
				endMs: 2750,
				sourceStartMs: 3200,
				speed: 1,
				muted: true,
			},
		],
		annotationRegions: [
			annotation("annotation-1", 0, 3000, {
				type: "text",
				content: "New: one-click export",
				textContent: "New: one-click export",
				style: {
					backgroundColor: "#111827",
					textDecoration: "underline",
					fontStyle: "italic",
				},
			}),
			annotation("annotation-2", 500, 2500, {
				type: "figure",
				figureData: { arrowDirection: "up-right", color: "#ef4444", strokeWidth: 6 },
			}),
			annotation("annotation-3", 0, 2000, { type: "image", imageContent: RED_PIXEL_PNG }),
			annotation("annotation-4", 1000, 3000, { type: "blur", position: { x: 60, y: 60 } }),
		],
		autoCaptions: [
			{
				id: "cue-1",
				startMs: 0,
				endMs: 1500,
				text: "Exports are faster now",
				words: [
					{ text: "Exports", startMs: 0, endMs: 400 },
					{ text: "are", startMs: 400, endMs: 700, leadingSpace: true },
					{ text: "faster", startMs: 700, endMs: 1100, leadingSpace: true },
					{ text: "now", startMs: 1100, endMs: 1500, leadingSpace: true },
				],
			},
			{ id: "cue-2", startMs: 1600, endMs: 3000, text: "and they keep every effect" },
		],
		autoCaptionSettings: { enabled: true, animationStyle: "pop", maxRows: 2 },
		keystrokeOverlay: { enabled: true },
		webcam: { enabled: true, sourcePath: webcam, positionPreset: "top-left", shadow: 0.6 },
		audioRegions: [{ id: "audio-1", startMs: 0, endMs: 3000, audioPath: music, volume: 0.5 }],
	});
}

test("a polished project opened from Finder exports every effect, with a captions file", async ({
	launch,
	profile,
}) => {
	const project = await writePolishedProject(profile);
	// Opening a .frame from Finder launches Framelo with the file as an argument.
	const app = await launch({ args: [project] });
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await expect(editor.getByRole("button", { name: "Rename project" })).toHaveText(
		"Release notes",
	);
	await expect(timelineClips(editor)).toHaveCount(3);

	const sheet = await openExportSheet(editor);
	await sheet.getByRole("button", { name: "More options" }).click();
	const captionsFile = sheet.getByRole("switch", { name: "Export captions file" });
	await captionsFile.focus();
	await editor.keyboard.press("Space");
	await expect(captionsFile).toBeChecked();

	const output = path.join(profile.exportsDir, "Release notes.mp4");
	await exportTo(app, sheet, output);

	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "h264", width: 1280, height: 720, hasAudio: true });
	expect(result.durationSec).toBeCloseTo(2.75, 1);
	expect(await audioPeakDb(output)).toBeGreaterThan(-30);
	const srt = path.join(profile.exportsDir, "Release notes.srt");
	await expect.poll(() => exists(srt)).toBe(true);
	expect(await fs.readFile(srt, "utf8")).toContain("Exports are faster now");
	expect(await fs.readFile(path.join(profile.exportsDir, "Release notes.vtt"), "utf8")).toContain(
		"and they keep every effect",
	);
});
