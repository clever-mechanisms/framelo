import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../appPaths", () => ({
	USER_DATA_PATH: "/tmp/framelo-test",
	RECORDINGS_DIR: "/tmp/framelo-test",
}));
vi.mock("../ffmpeg/binary", async () => {
	const require = createRequire(import.meta.url);
	return { getFfmpegBinaryPath: () => require("ffmpeg-static") };
});

import { findAudioMixTempPaths } from "./audioMixTempFiles";
import { mixNativeMacAudioIntoVideo } from "./macInlineAudio";
import { getEmbeddedAudioInfo } from "./mediaProbe";

const require = createRequire(import.meta.url);
const ffmpeg = require("ffmpeg-static") as string;
const run = promisify(execFile);

let dir = "";
let videoPath = "";
let systemPath = "";
let micPath = "";

beforeEach(async () => {
	dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "framelo-inline-mix-")));
	videoPath = path.join(dir, "recording-1.mp4");
	systemPath = path.join(dir, "recording-1.system.m4a");
	micPath = path.join(dir, "recording-1.mic.m4a");
	// Like the capture helper: system audio inline, both sources as sidecars.
	await run(ffmpeg, [
		"-v",
		"error",
		"-f",
		"lavfi",
		"-i",
		"testsrc2=s=160x90:r=30:d=2",
		"-f",
		"lavfi",
		"-i",
		"sine=f=440:d=2",
		"-c:v",
		"libx264",
		"-pix_fmt",
		"yuv420p",
		"-c:a",
		"aac",
		videoPath,
	]);
	for (const [filePath, frequency] of [
		[systemPath, 440],
		[micPath, 880],
	] as const) {
		await run(ffmpeg, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`sine=f=${frequency}:d=2`,
			"-c:a",
			"aac",
			filePath,
		]);
	}
});

afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

describe("mixNativeMacAudioIntoVideo", () => {
	it("can leave the validated mix staged next to the untouched video", async () => {
		const original = await fs.readFile(videoPath);
		const outputPath = `${videoPath}.mix-staged.tmp`;

		const stagedPath = await mixNativeMacAudioIntoVideo(videoPath, systemPath, micPath, 2, {
			outputPath,
			publish: false,
		});

		expect(stagedPath).toBe(outputPath);
		expect((await fs.readFile(videoPath)).equals(original)).toBe(true);
		expect((await getEmbeddedAudioInfo(outputPath)).nativeMacMix).toBe(true);
		expect((await getEmbeddedAudioInfo(videoPath)).nativeMacMix).toBe(false);
	}, 30_000);

	it("publishes over the video by default and leaves no staging file", async () => {
		expect(await mixNativeMacAudioIntoVideo(videoPath, systemPath, micPath)).toBe(videoPath);
		expect((await getEmbeddedAudioInfo(videoPath)).nativeMacMix).toBe(true);
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
	}, 30_000);

	it("stops when aborted and removes its staging file", async () => {
		const original = await fs.readFile(videoPath);
		const controller = new AbortController();
		controller.abort();

		await expect(
			mixNativeMacAudioIntoVideo(videoPath, systemPath, micPath, 2, {
				publish: false,
				signal: controller.signal,
			}),
		).rejects.toThrow();
		expect((await fs.readFile(videoPath)).equals(original)).toBe(true);
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
	});
});
