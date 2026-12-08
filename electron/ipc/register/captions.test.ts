import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	approvedPaths: new Map<string, string>(),
	detectRecordingSilences: vi.fn(),
	showOpenDialog: vi.fn(),
	showSaveDialog: vi.fn(),
	cancelWhisperModelDownload: vi.fn(),
}));
vi.mock("electron", () => ({
	dialog: {
		showOpenDialog: mocks.showOpenDialog,
		showSaveDialog: mocks.showSaveDialog,
	},
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(channel, handler),
	},
}));
vi.mock("../captions/generate", () => ({}));
vi.mock("../captions/recordingSilences", () => ({
	detectRecordingSilences: mocks.detectRecordingSilences,
}));
vi.mock("../captions/whisper", () => ({
	cancelWhisperModelDownload: mocks.cancelWhisperModelDownload,
}));
vi.mock("../../ipcCore/constants", () => ({ PROJECT_FILE_EXTENSIONS: [] }));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "/bin/ffmpeg" }));
vi.mock("../project/manager", () => ({
	resolveApprovedLocalMediaPath: async (requested: string) =>
		mocks.approvedPaths.get(requested) ?? null,
}));
vi.mock("../../ipcCore/state", () => ({}));
vi.mock("../../ipcCore/utils", () => ({}));

import { registerCaptionHandlers } from "./captions";

function detectSilences(options: unknown) {
	return mocks.handlers.get("detect-recording-silences")?.({}, options);
}

let tempDir: string;

beforeEach(async () => {
	vi.clearAllMocks();
	mocks.handlers.clear();
	mocks.approvedPaths = new Map([
		["/rec/video.mp4", "/real/rec/video.mp4"],
		["/rec/mic.wav", "/real/rec/mic.wav"],
	]);
	mocks.detectRecordingSilences.mockResolvedValue({ silences: [] });
	tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-captions-ipc-"));
	registerCaptionHandlers();
});

afterEach(async () => {
	await fs.rm(tempDir, { recursive: true, force: true });
});

describe("detect-recording-silences", () => {
	it("analyses the approved sources with a non-negative start delay", async () => {
		const result = await detectSilences({
			sources: [
				{ path: "/rec/video.mp4", startDelayMs: -40 },
				{ path: "/rec/mic.wav", startDelayMs: "120" },
				{ path: "" },
				{ path: 7 },
				null,
			],
			videoDurationMs: 5000,
			noiseDb: -35,
		});

		expect(result).toEqual({ success: true, silences: [] });
		expect(mocks.detectRecordingSilences).toHaveBeenCalledWith(
			"/bin/ffmpeg",
			[
				{ path: "/real/rec/video.mp4", startDelayMs: 0 },
				{ path: "/real/rec/mic.wav", startDelayMs: 120 },
			],
			5000,
			{ noiseDb: -35 },
		);
	});

	it("refuses to read any source outside the approved paths", async () => {
		const result = await detectSilences({
			sources: [{ path: "/rec/video.mp4" }, { path: "/Users/someone/secret.wav" }],
		});

		expect(result).toEqual({ success: false, error: "Path is not approved for reading" });
		expect(mocks.detectRecordingSilences).not.toHaveBeenCalled();
	});

	it("treats a malformed source list as no sources", async () => {
		await detectSilences({ sources: "not-a-list" });

		expect(mocks.detectRecordingSilences).toHaveBeenCalledWith("/bin/ffmpeg", [], null, {
			noiseDb: undefined,
		});
	});

	it("reports a detection failure instead of throwing over IPC", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		mocks.detectRecordingSilences.mockRejectedValue(new Error("ffmpeg crashed"));

		expect(await detectSilences({ sources: [] })).toEqual({
			success: false,
			error: "Error: ffmpeg crashed",
		});
	});
});

describe("standalone subtitle import and export IPC", () => {
	it("imports cues from a selected WebVTT file and handles canceled or empty files", async () => {
		const importHandler = mocks.handlers.get("import-captions-file");
		expect(importHandler).toBeDefined();

		mocks.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
		expect(await importHandler?.({})).toEqual({ success: false, canceled: true });

		const vttPath = path.join(tempDir, "demo.vtt");
		await fs.writeFile(
			vttPath,
			"WEBVTT\n\n00:00.500 --> 00:02.000\n<i>Hello</i> VTT\n",
			"utf8",
		);
		mocks.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [vttPath] });
		expect(await importHandler?.({})).toEqual({
			success: true,
			path: vttPath,
			cues: [{ id: "caption-1", startMs: 500, endMs: 2000, text: "Hello VTT" }],
		});

		const emptyPath = path.join(tempDir, "empty.srt");
		await fs.writeFile(emptyPath, "not subtitles", "utf8");
		mocks.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [emptyPath] });
		expect(await importHandler?.({})).toMatchObject({
			success: false,
			error: expect.stringContaining("No valid subtitle cues"),
		});
	});

	it("exports projected cues directly to .srt or .vtt without rendering video", async () => {
		const exportHandler = mocks.handlers.get("export-captions-file");
		expect(exportHandler).toBeDefined();

		expect(await exportHandler?.({}, { cues: [] })).toEqual({
			success: false,
			error: "No captions are available to export.",
		});

		const cues = [{ startMs: 1000, endMs: 2500, text: "Standalone subtitle" }];
		mocks.showSaveDialog.mockResolvedValueOnce({ canceled: true, filePath: undefined });
		expect(await exportHandler?.({}, { cues, suggestedName: "demo.mp4" })).toEqual({
			success: false,
			canceled: true,
		});

		const srtOut = path.join(tempDir, "demo.srt");
		mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: srtOut });
		expect(await exportHandler?.({}, { cues, suggestedName: "demo.mp4" })).toEqual({
			success: true,
			path: srtOut,
			format: "srt",
		});
		expect(await fs.readFile(srtOut, "utf8")).toBe(
			"1\n00:00:01,000 --> 00:00:02,500\nStandalone subtitle",
		);

		const vttOut = path.join(tempDir, "demo.vtt");
		mocks.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: vttOut });
		expect(await exportHandler?.({}, { cues, format: "vtt" })).toEqual({
			success: true,
			path: vttOut,
			format: "vtt",
		});
		expect(await fs.readFile(vttOut, "utf8")).toBe(
			"WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nStandalone subtitle",
		);
	});

	it("forwards model download cancellation over IPC", async () => {
		const cancelHandler = mocks.handlers.get("cancel-whisper-model-download");
		expect(await cancelHandler?.({}, "large-v3-turbo-q5_0")).toEqual({ success: true });
		expect(mocks.cancelWhisperModelDownload).toHaveBeenCalledWith("large-v3-turbo-q5_0");
	});
});
