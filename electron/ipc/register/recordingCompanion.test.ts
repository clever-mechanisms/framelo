import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => Promise<Record<string, unknown>>>(),
	directory: "",
	validate: vi.fn(async () => ({ fileSizeBytes: 16, durationSeconds: 1 })),
}));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (name: string, handler: (...args: unknown[]) => Promise<Record<string, unknown>>) =>
			mocks.handlers.set(name, handler),
	},
	app: {},
	BrowserWindow: {},
	desktopCapturer: {},
	dialog: {},
	shell: {},
	systemPreferences: {},
}));
vi.mock("../../appPaths", () => ({ USER_DATA_PATH: "/unused-test-profile" }));
vi.mock("../../windows", () => ({}));
vi.mock("../../hudOverlayCaptureProtection", () => ({}));
vi.mock("../cursor/bounds", () => ({}));
vi.mock("../cursor/interaction", () => ({}));
vi.mock("../cursor/monitor", () => ({}));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "mock-ffmpeg" }));
vi.mock("../recording/webmDuration", () => {
	const remux = async (_ffmpeg: string, filePath: string) => {
		const finalPath = filePath.replace(/\.webm$/, ".mp4");
		await fs.rename(filePath, finalPath);
		return finalPath;
	};
	return { finishWebmRecording: remux, remuxH264WebmToMp4: remux };
});
vi.mock("../paths/binaries", () => ({}));
vi.mock("../project/manager", () => ({}));
vi.mock("../recording/diagnostics", () => ({
	getRecordingDiagnosticsPath: (p: string) => `${p}.diagnostics.json`,
}));
vi.mock("../recording/videoValidation", () => ({ validateRecordedVideo: mocks.validate }));
vi.mock("../recording/companionAudio", () => ({}));
vi.mock("../recording/mediaProbe", () => ({}));
vi.mock("../recording/sessionTeardown", () => ({}));
vi.mock("../recording/events", () => ({}));
vi.mock("./sources", () => ({}));
vi.mock("../../ipcCore/utils", () => ({
	getRecordingsDir: async () => mocks.directory,
	getTelemetryPathForVideo: (videoPath: string) => `${videoPath}.cursor.json`,
}));

import * as state from "../../ipcCore/state";
import { cursorCaptureSession } from "../cursor/captureSession";
import { finalizeStoredVideo } from "../recording/mac";
import { registerRecordingHandlers } from "./recording";

const samples = [{ timeMs: 300, cx: 0.4, cy: 0.6, interactionType: "click" as const }];
beforeEach(async () => {
	mocks.directory = await fs.mkdtemp(path.join(os.tmpdir(), "recording-companion-test-"));
	mocks.handlers.clear();
	mocks.validate.mockClear();
	// A stopped screen capture whose samples wait for its video.
	cursorCaptureSession.clearPendingSamples();
	for (const sample of samples) cursorCaptureSession.push({ ...sample });
	cursorCaptureSession.snapshotSamples();
	cursorCaptureSession.clearSamples();
	state.setCurrentVideoPath("previous-screen.mp4");
	state.setCurrentProjectPath("previous-project.framelo");
	state.setLastNativeCaptureDiagnostics(null);
	registerRecordingHandlers();
});
afterEach(async () => {
	await fs.rm(mocks.directory, { recursive: true, force: true });
	cursorCaptureSession.clearPendingSamples();
	state.setCurrentVideoPath(null);
	state.setCurrentProjectPath(null);
});

it.each([
	["memory", "mp4"],
	["stream", "mp4"],
	["memory", "webm"],
	["stream", "webm"],
])("keeps screen telemetry and editor state for a %s webcam save of %s", async (mode, extension) => {
	const name = `recording-1720588800000-webcam.${extension}`;
	const videoPath = path.join(mocks.directory, name.replace(/\.webm$/, ".mp4"));
	const bytes = new Uint8Array(16).buffer;
	let result;
	if (mode === "memory") {
		result = await mocks.handlers.get("store-recorded-video")!({}, bytes, name);
	} else {
		const sender = Object.assign(new EventEmitter(), { id: 42 });
		const event = { sender };
		const opened = await mocks.handlers.get("open-recording-file-stream")!(event, name);
		expect(opened.success).toBe(true);
		expect(
			await mocks.handlers.get("append-recording-file-stream")!(
				event,
				opened.streamId,
				bytes,
			),
		).toEqual({ success: true });
		result = await mocks.handlers.get("close-recording-file-stream")!(
			event,
			opened.streamId,
			name,
		);
	}
	expect(result).toMatchObject({ success: true, path: videoPath });
	expect(mocks.validate).toHaveBeenCalledWith(videoPath);
	expect((await fs.stat(videoPath)).size).toBe(bytes.byteLength);
	expect(cursorCaptureSession.pendingSamples).toEqual(samples);
	expect(state.ipcState.currentVideoPath).toBe("previous-screen.mp4");
	expect(state.ipcState.currentProjectPath).toBe("previous-project.framelo");
	await expect(fs.access(`${videoPath}.cursor.json`)).rejects.toThrow();

	const screenPath = path.join(mocks.directory, "recording-1720588800000.mp4");
	await finalizeStoredVideo(screenPath);
	expect(JSON.parse(await fs.readFile(`${screenPath}.cursor.json`, "utf8")).samples).toEqual(
		samples,
	);
	expect(cursorCaptureSession.pendingSamples).toEqual([]);
	expect(state.ipcState.currentVideoPath).toBe(screenPath);
});
