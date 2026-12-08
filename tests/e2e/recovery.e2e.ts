import fs from "node:fs/promises";
import path from "node:path";
import {
	audioPeakDb,
	exists,
	expect,
	probeVideo,
	test,
	timelineClips,
	writeClip,
	writeTone,
} from "./fixtures";
import type { FrameloProfile } from "./support/profile";

const STARTED_AT = Date.UTC(2026, 9, 20, 9, 30);

/**
 * What a capture cut short by a crash leaves in the recordings folder: the video and its audio
 * sidecars, and the marker the app writes when a capture starts and removes once it is saved.
 */
async function leaveUnfinishedRecording(
	profile: FrameloProfile,
	name: string,
	writeVideo: (videoPath: string) => Promise<void>,
) {
	await fs.mkdir(profile.recordingsDir, { recursive: true });
	const video = path.join(profile.recordingsDir, `${name}.mp4`);
	await writeVideo(video);
	await writeTone(path.join(profile.recordingsDir, `${name}.system.m4a`), {
		seconds: 2,
		toneHz: 330,
	});
	await writeTone(path.join(profile.recordingsDir, `${name}.mic.m4a`), {
		seconds: 2,
		toneHz: 660,
	});
	const marker = path.join(profile.recordingsDir, `${name}.framelo-capture.json`);
	await fs.writeFile(
		marker,
		JSON.stringify({
			version: 1,
			videoFileName: `${name}.mp4`,
			systemAudioFileName: `${name}.system.m4a`,
			microphoneFileName: `${name}.mic.m4a`,
			webcamFileName: null,
			startedAt: STARTED_AT,
		}),
	);
	return { video, marker };
}

test("a recording a crash cut short is recovered, with its sound, and opens in the editor", async ({
	launch,
	profile,
}) => {
	const { video, marker } = await leaveUnfinishedRecording(
		profile,
		"recording-1760952600000",
		(target) => writeClip(target, { seconds: 2, toneHz: 440, fragmented: true }),
	);
	const app = await launch();
	const hud = await app.window("hud-overlay");

	const prompt = hud
		.getByRole("listitem")
		.filter({ hasText: "A recording didn't finish saving" });
	await expect(prompt).toContainText("Recover it to keep everything");
	await prompt.getByRole("button", { name: "Recover" }).click();

	const editor = await app.window("editor");
	await expect(timelineClips(editor)).toHaveCount(1);
	expect(await exists(marker)).toBe(false);
	// The fragmented capture is now a regular video with the sidecars mixed into its sound.
	const result = await probeVideo(video);
	expect(result).toMatchObject({ codec: "h264", width: 1280, height: 720, hasAudio: true });
	expect(await audioPeakDb(video)).toBeGreaterThan(-30);
});

test("a recording that stopped before anything was saved can only be discarded", async ({
	launch,
	profile,
}) => {
	const { video, marker } = await leaveUnfinishedRecording(
		profile,
		"recording-1760952700000",
		(target) => fs.writeFile(target, "not a movie"),
	);
	const app = await launch();
	const hud = await app.window("hud-overlay");

	const prompt = hud
		.getByRole("listitem")
		.filter({ hasText: "A recording didn't finish saving" });
	await expect(prompt).toContainText("It stopped before any of it was saved.");
	await expect(prompt.getByRole("button", { name: "Recover" })).toHaveCount(0);
	await prompt.getByRole("button", { name: "Discard" }).click();

	await expect(prompt).toHaveCount(0);
	expect(await exists(video)).toBe(false);
	expect(await exists(marker)).toBe(false);
});
