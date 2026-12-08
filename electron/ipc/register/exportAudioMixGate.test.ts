import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	copyFileToClipboard: vi.fn(() => ({ success: true })),
	muxExportedVideoAudioBuffer: vi.fn(async () => ({ outputPath: "/tmp/muxed.mp4", metrics: {} })),
}));

vi.mock("electron", () => ({
	app: {
		getAppPath: () => process.cwd(),
		getPath: () => os.tmpdir(),
		isPackaged: false,
	},
	BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] },
	clipboard: {},
	dialog: { showSaveDialog: vi.fn() },
	ipcMain: {
		handle: (name: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(name, handler),
		on: vi.fn(),
	},
}));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "ffmpeg" }));
vi.mock("../export/fileClipboard", () => ({ copyFileToClipboard: mocks.copyFileToClipboard }));
vi.mock("../project/manager", () => ({
	isAllowedLocalReadPath: () => true,
	resolveApprovedLocalMediaPath: async (filePath: string) => filePath,
}));
vi.mock("../export/nativeExportAudio", async (importOriginal) => ({
	...(await importOriginal<typeof import("../export/nativeExportAudio")>()),
	muxExportedVideoAudioBuffer: mocks.muxExportedVideoAudioBuffer,
}));

import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import { registerExportHandlers } from "./export";

let dir = "";
let videoPath = "";

beforeEach(async () => {
	dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "framelo-export-gate-")));
	videoPath = path.join(dir, "recording-1.mp4");
	await fs.writeFile(videoPath, "unmixed video");
	mocks.handlers.clear();
	mocks.copyFileToClipboard.mockClear();
	mocks.muxExportedVideoAudioBuffer.mockClear();
	registerExportHandlers();
});

afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

/** Runs `call` while the recording's mix is pending and checks it waits for the mix. */
async function expectGatedByMix(call: () => unknown, sideEffect: ReturnType<typeof vi.fn>) {
	const mix = backgroundAudioMixer.reserve(videoPath);
	let settled = false;
	const pending = Promise.resolve(call()).finally(() => {
		settled = true;
	});
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(settled).toBe(false);
	expect(sideEffect).not.toHaveBeenCalled();

	// The stop's reservation ends (a real mix ends the same way, staged or failed).
	mix.abandon();
	const result = await pending;
	expect(sideEffect).toHaveBeenCalledOnce();
	return result;
}

it("copies a just-stopped recording to the clipboard only after its audio mix", async () => {
	const result = await expectGatedByMix(
		() => mocks.handlers.get("copy-file-to-clipboard")!({}, videoPath),
		mocks.copyFileToClipboard,
	);
	expect(result).toEqual({ success: true });
});

it("muxes export audio from a just-stopped recording only after its audio mix", async () => {
	const result = await expectGatedByMix(
		() =>
			mocks.handlers.get("mux-exported-video-audio")!({}, new ArrayBuffer(8), {
				audioMode: "copy-source",
				audioSourcePath: videoPath,
			}),
		mocks.muxExportedVideoAudioBuffer,
	);
	expect(result).toMatchObject({ success: true });
});

it("does not wait for anything when no mix is pending", async () => {
	expect(await mocks.handlers.get("copy-file-to-clipboard")!({}, videoPath)).toEqual({
		success: true,
	});
	expect(mocks.copyFileToClipboard).toHaveBeenCalledOnce();
});
