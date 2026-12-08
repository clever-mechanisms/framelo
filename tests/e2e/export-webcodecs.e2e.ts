/**
 * Exports through the WebCodecs encoder, the path an export falls back to when the native
 * encoder can't run (a bench launch forces it with FRAMELO_SMOKE_EXPORT_BACKEND=webcodecs). Its
 * audio has its own pipeline: AAC copied as it is, other codecs re-encoded, an offline mix for
 * music and sidecars, or an FFmpeg mux once the edit has cuts or speed changes.
 */
import path from "node:path";
import { audioPeakDb, expect, probeVideo, test, writeClip, writeTone } from "./fixtures";
import { runBenchExport } from "./support/bench";
import type { FrameloProfile } from "./support/profile";
import { writeProject } from "./support/projects";

test.setTimeout(120_000);

type Source = { input: string } | { project: string };

type Case = {
	name: string;
	/** Writes the recording (and project) to export. */
	write: (profile: FrameloProfile) => Promise<Source>;
	/** The edited timeline's length. */
	durationSec: number;
	/** The exported audio track's codec, or null for a silent export. */
	audioCodec: "aac" | null;
	/** More bench settings (FRAMELO_SMOKE_EXPORT_* without the prefix). */
	settings?: Record<string, string>;
	/** The exported video codec (H.264 unless `settings` pick HEVC). */
	videoCodec?: "h264" | "hevc";
};

/** A 1280×720 recording in the profile's media folder, with a tone when `toneHz` is set. */
async function recording(profile: FrameloProfile, name: string, seconds: number, toneHz?: number) {
	const video = path.join(profile.mediaDir, name);
	await writeClip(video, { seconds, toneHz });
	return video;
}

/** A project on a 4 s recording with a 440 Hz tone, with `editor` as its edits. */
async function editedProject(profile: FrameloProfile, editor: Record<string, unknown>) {
	const video = await recording(profile, "Demo.mp4", 4, 440);
	return {
		project: await writeProject(path.join(profile.mediaDir, "Demo.frame"), video, editor),
	};
}

const CASES: Case[] = [
	{
		name: "an MP4 with AAC sound copies its sound as it is",
		write: async (profile) => ({ input: await recording(profile, "Demo.mp4", 2, 440) }),
		durationSec: 2,
		audioCodec: "aac",
	},
	{
		name: "an MP4 picked as HEVC encodes HEVC and keeps its sound",
		write: async (profile) => ({ input: await recording(profile, "Demo.mp4", 2, 440) }),
		durationSec: 2,
		audioCodec: "aac",
		settings: { VIDEO_CODEC: "hevc" },
		videoCodec: "hevc",
	},
	{
		// Regression: the Opus track came out silent (the demuxer was still busy with an unread
		// AAC passthrough stream when the re-encode asked for the track).
		name: "a WebM with Opus sound re-encodes its sound to AAC",
		write: async (profile) => ({ input: await recording(profile, "Capture.webm", 2, 440) }),
		durationSec: 2,
		audioCodec: "aac",
	},
	{
		name: "a silent recording exports without an audio track",
		write: async (profile) => ({ input: await recording(profile, "Silent.mp4", 2) }),
		durationSec: 2,
		audioCodec: null,
	},
	{
		name: "a silent MP4 takes its sound from a system-audio sidecar",
		write: async (profile) => {
			const video = await recording(profile, "Screen.mp4", 2);
			await writeTone(path.join(profile.mediaDir, "Screen.system.m4a"), {
				seconds: 2,
				toneHz: 330,
			});
			return { input: video };
		},
		durationSec: 2,
		audioCodec: "aac",
	},
	{
		name: "an MP4 with a browser microphone WAV mixes both",
		write: async (profile) => {
			const video = await recording(profile, "Talk.mp4", 2, 440);
			await writeTone(path.join(profile.mediaDir, "Talk.mic.wav"), {
				seconds: 2,
				toneHz: 660,
			});
			return { input: video };
		},
		durationSec: 2,
		audioCodec: "aac",
	},
	{
		name: "a project with a cut drops the cut from picture and sound",
		write: (profile) =>
			editedProject(profile, { trimRegions: [{ id: "trim-1", startMs: 1000, endMs: 2000 }] }),
		durationSec: 3,
		audioCodec: "aac",
	},
	{
		name: "a project with a music track mixes it under the recording",
		write: async (profile) => {
			const music = path.join(profile.mediaDir, "Music.m4a");
			await writeTone(music, { seconds: 3, toneHz: 220 });
			return editedProject(profile, {
				audioRegions: [
					{ id: "audio-1", startMs: 500, endMs: 3500, audioPath: music, volume: 0.5 },
				],
			});
		},
		durationSec: 4,
		audioCodec: "aac",
	},
	{
		name: "a project with a clip at 2× plays its sound at that speed",
		write: (profile) =>
			editedProject(profile, {
				clipRegions: [
					{ id: "clip-1", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 1 },
					{ id: "clip-2", startMs: 1000, endMs: 2500, sourceStartMs: 1000, speed: 2 },
				],
			}),
		durationSec: 2.5,
		audioCodec: "aac",
	},
	{
		name: "a project cut into clips renders their sound in order",
		write: (profile) =>
			editedProject(profile, {
				clipRegions: [
					{ id: "clip-1", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 1 },
					{ id: "clip-2", startMs: 1000, endMs: 2500, sourceStartMs: 2500, speed: 1 },
				],
			}),
		durationSec: 2.5,
		audioCodec: "aac",
	},
	{
		name: "a project cut into clips mixes its music track along the cuts",
		write: async (profile) => {
			const music = path.join(profile.mediaDir, "Voice-over.wav");
			await writeTone(music, { seconds: 2, toneHz: 220 });
			return editedProject(profile, {
				clipRegions: [
					{ id: "clip-1", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 1 },
					{ id: "clip-2", startMs: 1000, endMs: 2500, sourceStartMs: 2500, speed: 1 },
				],
				audioRegions: [
					{ id: "audio-1", startMs: 500, endMs: 2500, audioPath: music, volume: 0.8 },
				],
			});
		},
		durationSec: 2.5,
		audioCodec: "aac",
	},
	{
		name: "a project on a blurred photo wallpaper",
		write: (profile) =>
			editedProject(profile, {
				wallpaper: "/wallpapers/sonoma-clouds.jpg",
				backgroundBlur: 4,
			}),
		durationSec: 4,
		audioCodec: "aac",
	},
	{
		name: "a project on a blurred video wallpaper",
		write: (profile) =>
			editedProject(profile, { wallpaper: "/wallpapers/wispysky.mp4", backgroundBlur: 3 }),
		durationSec: 4,
		audioCodec: "aac",
	},
	{
		// The wallpaper decoder restarts each time the 4 s edit wraps the 1 s clip.
		name: "a project on a short video wallpaper of its own, looped",
		write: async (profile) => {
			const wallpaper = path.join(profile.mediaDir, "Loop.mp4");
			await writeClip(wallpaper, { seconds: 1, width: 640, height: 360 });
			return editedProject(profile, { wallpaper });
		},
		durationSec: 4,
		audioCodec: "aac",
	},
];

for (const { name, write, durationSec, audioCodec, settings, videoCodec = "h264" } of CASES) {
	test(`a WebCodecs export of ${name}`, async ({ launch, profile }) => {
		const source = await write(profile);
		const output = path.join(profile.exportsDir, "Export.mp4");
		const report = await runBenchExport(launch, {
			...source,
			output,
			settings: { BACKEND: "webcodecs", ...settings },
		});
		expect(report.error).toBeUndefined();
		expect(report).toMatchObject({
			success: true,
			phase: "saved",
			backendPreference: "webcodecs",
			metrics: { encodeBackend: "webcodecs" },
		});

		const result = await probeVideo(output);
		expect(result).toMatchObject({ codec: videoCodec, audioCodec });
		// A re-encoded AAC sidecar runs a few audio frames (encoder delay) past the picture.
		expect(Math.abs(result.durationSec - durationSec)).toBeLessThan(0.2);
		if (audioCodec) expect(await audioPeakDb(output)).toBeGreaterThan(-30);
	});
}
