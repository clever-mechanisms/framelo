import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	directory: "",
}));

vi.mock("electron", () => ({
	app: { getPath: () => os.tmpdir() },
	BrowserWindow: { getAllWindows: () => [] },
	ipcMain: {
		handle: (name: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(name, handler),
	},
}));
vi.mock("../../appPaths", () => ({
	USER_DATA_PATH: "/unused-test-profile",
	RECORDINGS_DIR: "/unused-test-recordings",
}));
vi.mock("../ffmpeg/binary", async () => {
	const require = createRequire(import.meta.url);
	return { getFfmpegBinaryPath: () => require("ffmpeg-static") };
});
vi.mock("../../ipcCore/utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../ipcCore/utils")>()),
	getRecordingsDir: async () => mocks.directory,
}));

import { findAudioMixTempPaths } from "../recording/audioMixTempFiles";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import { getEmbeddedAudioInfo } from "../recording/mediaProbe";
import {
	getCaptureMarkerPath,
	markCaptureAwaitingAudioMix,
	writeCaptureMarker,
} from "../recording/unfinishedRecordings";
import { registerUnfinishedRecordingHandlers } from "./unfinishedRecordings";

const ffmpeg = createRequire(import.meta.url)("ffmpeg-static") as string;
const run = promisify(execFile);

/**
 * A recording as Stop leaves it before its background mix: the native MP4 with system
 * audio inline, both audio sidecars, and the capture marker flagged as awaiting the mix.
 */
async function writeStoppedRecording(name: string) {
	const videoPath = path.join(mocks.directory, `${name}.mp4`);
	const systemAudioPath = path.join(mocks.directory, `${name}.system.m4a`);
	const microphonePath = path.join(mocks.directory, `${name}.mic.m4a`);
	const lavfi = (source: string) => ["-f", "lavfi", "-i", source];
	await run(ffmpeg, [
		"-v",
		"error",
		...lavfi("testsrc2=s=160x90:r=30:d=1"),
		...lavfi("sine=f=440:d=1"),
		"-c:v",
		"libx264",
		"-pix_fmt",
		"yuv420p",
		"-c:a",
		"aac",
		videoPath,
	]);
	await run(ffmpeg, ["-v", "error", ...lavfi("sine=f=440:d=1"), "-c:a", "aac", systemAudioPath]);
	await run(ffmpeg, ["-v", "error", ...lavfi("sine=f=880:d=1"), "-c:a", "aac", microphonePath]);
	await writeCaptureMarker({ videoPath, systemAudioPath, microphonePath });
	await markCaptureAwaitingAudioMix(videoPath);
	return { videoPath, systemAudioPath, microphonePath };
}

async function exists(filePath: string) {
	return fs.access(filePath).then(
		() => true,
		() => false,
	);
}

type ListResult = { success: boolean; recordings: Array<{ videoPath: string }> };

beforeEach(async () => {
	mocks.directory = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "framelo-unfinished-ipc-")),
	);
	mocks.handlers.clear();
	registerUnfinishedRecordingHandlers();
});

afterEach(async () => {
	await fs.rm(mocks.directory, { recursive: true, force: true });
});

async function listed() {
	const result = (await mocks.handlers.get("list-unfinished-recordings")!()) as ListResult;
	return result.recordings.map((recording) => recording.videoPath);
}

it("does not offer a recording whose audio mix is still pending in this run", async () => {
	const videoPath = path.join(mocks.directory, "recording-1.mp4");
	await fs.writeFile(videoPath, "unmixed video");
	await writeCaptureMarker({ videoPath });
	expect(await listed()).toEqual([videoPath]);

	const mix = backgroundAudioMixer.reserve(videoPath);
	expect(await listed()).toEqual([]);
	expect(await mocks.handlers.get("recover-unfinished-recording")!({}, videoPath)).toMatchObject({
		success: false,
	});
	expect(await mocks.handlers.get("discard-unfinished-recording")!({}, videoPath)).toMatchObject({
		success: false,
	});
	expect(await fs.readFile(videoPath, "utf8")).toBe("unmixed video");

	mix.abandon();
	expect(await listed()).toEqual([videoPath]);
});

it("deletes a recording's leftover audio-mix staging files with it", async () => {
	const videoPath = path.join(mocks.directory, "recording-2.mp4");
	const staged = `${videoPath}.mix-5f1e.tmp`;
	await fs.writeFile(videoPath, "unmixed video");
	await fs.writeFile(staged, "mix from a crashed run");
	await writeCaptureMarker({ videoPath });

	expect(await mocks.handlers.get("discard-unfinished-recording")!({}, videoPath)).toEqual({
		success: true,
	});
	expect(await fs.readdir(mocks.directory)).toEqual([]);
});

it("mixes a finished recording whose mix was cut short again instead of offering it", async () => {
	const { videoPath, systemAudioPath, microphonePath } =
		await writeStoppedRecording("recording-3");
	// The previous run was killed with the mix staged but not yet in place.
	await fs.writeFile(`${videoPath}.mix-0a1b.tmp`, "staged by the killed run");
	mocks.handlers.clear();
	registerUnfinishedRecordingHandlers();

	expect(await listed()).toEqual([]);
	await backgroundAudioMixer.finish(videoPath);
	await vi.waitFor(() => expect(backgroundAudioMixer.isPending(videoPath)).toBe(false), {
		timeout: 20_000,
	});

	expect((await getEmbeddedAudioInfo(videoPath)).nativeMacMix).toBe(true);
	expect(await exists(getCaptureMarkerPath(videoPath))).toBe(false);
	expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
	expect(await exists(systemAudioPath)).toBe(true);
	expect(await exists(microphonePath)).toBe(true);
	expect(await listed()).toEqual([]);
}, 30_000);

it("only clears the marker when the mix was already in place before the crash", async () => {
	const { videoPath } = await writeStoppedRecording("recording-4");
	const marker = await fs.readFile(getCaptureMarkerPath(videoPath), "utf8");
	await backgroundAudioMixer.reserve(videoPath).start({
		videoPath,
		systemAudioPath: path.join(mocks.directory, "recording-4.system.m4a"),
		microphonePath: path.join(mocks.directory, "recording-4.mic.m4a"),
	});
	expect(await backgroundAudioMixer.finish(videoPath)).toBe("published");
	const mixed = await fs.readFile(videoPath);
	// Killed between the rename and the marker removal.
	await fs.writeFile(getCaptureMarkerPath(videoPath), marker);
	mocks.handlers.clear();
	registerUnfinishedRecordingHandlers();

	expect(await listed()).toEqual([]);
	expect(backgroundAudioMixer.isPending(videoPath)).toBe(false);
	expect(await exists(getCaptureMarkerPath(videoPath))).toBe(false);
	expect((await fs.readFile(videoPath)).equals(mixed)).toBe(true);
}, 30_000);

it("still offers a recording awaiting its mix whose microphone track is gone", async () => {
	const { videoPath, microphonePath } = await writeStoppedRecording("recording-5");
	await fs.rm(microphonePath);
	mocks.handlers.clear();
	registerUnfinishedRecordingHandlers();

	expect(await listed()).toEqual([videoPath]);
	expect(backgroundAudioMixer.isPending(videoPath)).toBe(false);
}, 30_000);
