import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CleanOptions = { sourcePath: string; level: string; signal: AbortSignal };

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	approvedPaths: new Map<string, string>(),
	getFfmpegBinaryPath: vi.fn(),
	cleanMicTrack: vi.fn(),
	rememberApprovedLocalReadPath: vi.fn(),
}));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(channel, handler),
	},
}));
vi.mock("../../appPaths", () => ({ USER_DATA_PATH: "/tmp/framelo-test-user-data" }));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: mocks.getFfmpegBinaryPath }));
vi.mock("../ffmpeg/voiceCleanup", () => ({
	cleanMicTrack: mocks.cleanMicTrack,
	isVoiceCleanupAbort: (error: unknown) => error instanceof Error && error.name === "AbortError",
}));
vi.mock("../project/manager", () => ({
	rememberApprovedLocalReadPath: mocks.rememberApprovedLocalReadPath,
	resolveApprovedLocalMediaPath: async (requested: string) =>
		mocks.approvedPaths.get(requested) ?? null,
}));
vi.mock("../recording/inlineAudioSource", () => ({ hasInlineMicrophoneAudio: async () => false }));

import { registerVoiceCleanupHandlers } from "./voiceCleanup";

const sender = { isDestroyed: () => false, send: vi.fn() };
let root: string;
let micPath: string;

function cleanMicTrack(request: unknown) {
	return mocks.handlers.get("clean-mic-track")?.({ sender }, request);
}

/** cleanMicTrack runs until the test finishes it, or rejects as aborted when its job is replaced. */
function cleanUntilFinished() {
	const finishers: Array<() => void> = [];
	mocks.cleanMicTrack.mockImplementation(
		(options: CleanOptions) =>
			new Promise((resolve, reject) => {
				options.signal.addEventListener("abort", () =>
					reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
				);
				finishers.push(() =>
					resolve({
						status: "ready",
						path: `${options.sourcePath}.${options.level}.wav`,
					}),
				);
			}),
	);
	return finishers;
}

beforeEach(async () => {
	vi.clearAllMocks();
	mocks.handlers.clear();
	root = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-voice-cleanup-"));
	micPath = path.join(root, "mic.wav");
	await fs.writeFile(micPath, "mic");
	mocks.approvedPaths = new Map([["/rec/mic.wav", micPath]]);
	mocks.getFfmpegBinaryPath.mockReturnValue("/bin/ffmpeg");
	registerVoiceCleanupHandlers();
});

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true });
});

describe("clean-mic-track", () => {
	it.each([
		[{ sourcePath: "/rec/mic.wav", level: "off" }],
		[{ sourcePath: "/rec/mic.wav", level: "loudest" }],
		[{ sourcePath: 42, level: "strong" }],
		[{ level: "strong" }],
		[null],
	])("does nothing for %j", async (request) => {
		expect(await cleanMicTrack(request)).toEqual({ status: "off" });
		expect(mocks.cleanMicTrack).not.toHaveBeenCalled();
	});

	it("refuses files the editor has not opened", async () => {
		expect(await cleanMicTrack({ sourcePath: "/etc/passwd", level: "strong" })).toEqual({
			status: "error",
			error: "Path is not approved for reading",
		});
		expect(mocks.cleanMicTrack).not.toHaveBeenCalled();
	});

	it("reports cleanup as unsupported when ffmpeg is unavailable", async () => {
		mocks.getFfmpegBinaryPath.mockImplementation(() => {
			throw new Error("ffmpeg missing");
		});

		expect(await cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "light" })).toEqual({
			status: "unsupported",
			reason: "Error: ffmpeg missing",
		});
	});

	it("joins the running job when the same level of the unchanged file is asked again", async () => {
		const finishers = cleanUntilFinished();

		const first = cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "balanced" });
		const second = cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "balanced" });
		await vi.waitFor(() => expect(finishers).toHaveLength(1));
		finishers[0]?.();

		const expected = { status: "ready", path: `${micPath}.balanced.wav` };
		expect(await first).toEqual(expected);
		expect(await second).toEqual(expected);
		expect(mocks.cleanMicTrack).toHaveBeenCalledOnce();
		expect(mocks.rememberApprovedLocalReadPath).toHaveBeenCalledWith(expected.path);
	});

	it("cancels the running job when another level is asked for", async () => {
		const finishers = cleanUntilFinished();

		const light = cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "light" });
		await vi.waitFor(() => expect(finishers).toHaveLength(1));
		const strong = cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "strong" });
		await vi.waitFor(() => expect(finishers).toHaveLength(2));
		finishers[1]?.();

		expect(await light).toEqual({ status: "cancelled" });
		expect(await strong).toEqual({ status: "ready", path: `${micPath}.strong.wav` });
	});

	it("restarts the job when the file changed since it started", async () => {
		const finishers = cleanUntilFinished();

		const before = cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "light" });
		await vi.waitFor(() => expect(finishers).toHaveLength(1));
		await fs.writeFile(micPath, "mic with a finalized tail");
		const after = cleanMicTrack({ sourcePath: "/rec/mic.wav", level: "light" });
		await vi.waitFor(() => expect(finishers).toHaveLength(2));
		finishers[1]?.();

		expect(await before).toEqual({ status: "cancelled" });
		expect(await after).toEqual({ status: "ready", path: `${micPath}.light.wav` });
	});
});
