import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	directory: "",
	helper: null as unknown as {
		stdout: EventEmitter;
		stderr: EventEmitter;
		stdin: { write: ReturnType<typeof vi.fn> };
		kill: ReturnType<typeof vi.fn>;
		outputPath: string;
		webcamOutputPath?: string;
	},
	releaseStart: () => {},
	startReached: false,
	waitForStart: vi.fn(),
	stop: vi.fn(),
	finalize: vi.fn(),
	prepareAudio: vi.fn(),
	mixAudio: vi.fn(),
	report: vi.fn(async (_options: Record<string, unknown>) => ({ response: 1 })),
	stateChanged: vi.fn(),
	stopResources: vi.fn(),
}));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (name: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(name, handler),
	},
	app: { getName: () => "Framelo" },
	BrowserWindow: { getAllWindows: () => [] },
	desktopCapturer: { getSources: async () => [] },
	dialog: { showMessageBox: mocks.report },
	shell: {},
	systemPreferences: { getMediaAccessStatus: () => "granted" },
}));
vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:child_process")>()),
	spawn: (_path: string, args: string[]) => {
		const config = JSON.parse(args[0]);
		mocks.helper.outputPath = config.outputPath;
		mocks.helper.webcamOutputPath = config.webcamOutputPath;
		return mocks.helper;
	},
}));
vi.mock("../../appPaths", () => ({ USER_DATA_PATH: "/unused-test-profile" }));
vi.mock("../../hudOverlayCaptureProtection", () => ({
	beginHudCaptureProtection: vi.fn(),
	getHudOverlayCaptureProtectionEnabled: () => false,
}));
vi.mock("../../windows", () => ({
	hideAreaRecordingBorder: vi.fn(),
	showAreaRecordingBorder: vi.fn(),
}));
vi.mock("../cursor/bounds", () => ({ startWindowBoundsCapture: vi.fn() }));
vi.mock("../cursor/monitor", () => ({ startNativeCursorMonitor: vi.fn() }));
vi.mock("../cursor/telemetry", () => ({
	sampleCursorPoint: vi.fn(),
	startCursorSampling: vi.fn(),
}));
vi.mock("../ffmpeg/binary", () => ({}));
vi.mock("../paths/binaries", () => ({
	ensureNativeCaptureHelperBinary: async () => "/fake-helper",
}));
vi.mock("../project/manager", () => ({}));
vi.mock("../recording/diagnostics", () => ({
	recordNativeCaptureDiagnostics: vi.fn(),
	getRecordingDiagnosticsPath: (p: string) => p + ".diagnostics.json",
}));
vi.mock("../recording/companionAudio", () => ({}));
vi.mock("../recording/mediaProbe", () => ({}));
vi.mock("../recording/videoValidation", () => ({}));
vi.mock("../recording/sessionTeardown", async (importOriginal) => ({
	...(await importOriginal<typeof import("../recording/sessionTeardown")>()),
	stopCursorRecordingResources: mocks.stopResources,
}));
vi.mock("../recording/events", () => ({}));
vi.mock("../recording/macInlineAudio", () => ({
	mixNativeMacAudioIntoVideo: mocks.mixAudio,
	readRecordingDurationSeconds: vi.fn(async () => 1),
}));
vi.mock("./sources", () => ({}));
vi.mock("../../ipcCore/utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../ipcCore/utils")>()),
	getRecordingsDir: async () => mocks.directory,
	getTelemetryPathForVideo: (p: string) => p + ".cursor.json",
	parseWindowId: () => null,
}));
vi.mock("../recording/mac", () => ({
	finalizeStoredVideo: mocks.finalize,
	inheritedMacCaptureDiagnostics: () => ({}),
	recoverNativeMacCaptureOutput: async () => null,
	repairNativeMacCaptureFiles: vi.fn(async () => {}),
}));
vi.mock("../recording/macAudioCompanions", () => ({
	assertRequestedMacAudioArtifacts: vi.fn(async () => {}),
	muxNativeMacRecordingWithAudio: vi.fn(async () => ({ artifactsVerified: true })),
	prepareNativeMacAudioCompanions: mocks.prepareAudio,
}));
vi.mock("../recording/nativeCaptureHelper", () => ({
	reportNativeCaptureInterrupted: vi.fn(),
	waitForNativeCaptureStart: mocks.waitForStart,
	waitForNativeCaptureStop: mocks.stop,
}));

import * as state from "../../ipcCore/state";
import { cursorCaptureSession } from "../cursor/captureSession";
import { resolveRecordingSession } from "../project/session";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import { nativeCaptureSession } from "../recording/nativeCaptureSession";
import { clearCaptureMarker, getCaptureMarkerPath } from "../recording/unfinishedRecordings";
import { registerRecordingHandlers } from "./recording";

beforeEach(async () => {
	mocks.directory = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-crash-test-"));
	mocks.handlers.clear();
	mocks.report.mockClear();
	mocks.stateChanged.mockClear();
	mocks.stopResources.mockClear();
	mocks.startReached = false;
	mocks.helper = Object.assign(new EventEmitter(), {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		stdin: { write: vi.fn() },
		kill: vi.fn(),
		outputPath: "",
	});
	mocks.waitForStart.mockImplementation(async () => {
		mocks.startReached = true;
		await new Promise<void>((resolve) => {
			mocks.releaseStart = resolve;
		});
		await fs.writeFile(mocks.helper.outputPath, "synthetic capture bytes");
	});
	mocks.stop.mockImplementation(async () => mocks.helper.outputPath);
	// Like the real finalizeStoredVideo, a finalized capture no longer needs crash recovery
	// (unless its audio mix still runs in the background).
	mocks.finalize.mockImplementation(
		async (p: string, options?: { keepCaptureMarker?: boolean }) => {
			if (!options?.keepCaptureMarker) await clearCaptureMarker(p);
			return { success: true, path: p };
		},
	);
	mocks.prepareAudio.mockReset();
	mocks.prepareAudio.mockResolvedValue({ artifactsVerified: true, mixPlan: null });
	mocks.mixAudio.mockReset();
	nativeCaptureSession.reset();
	cursorCaptureSession.end();
	registerRecordingHandlers(mocks.stateChanged);
});
afterEach(async () => {
	nativeCaptureSession.reset();
	cursorCaptureSession.end();
	await fs.rm(mocks.directory, { recursive: true, force: true });
});

it.each([
	{ name: "known video epoch", epoch: 600, expected: 600 },
	{ name: "fractional epoch", epoch: 600.6, expected: 601 },
	{ name: "future epoch", epoch: 2000, expected: 1000 },
	{ name: "omitted epoch", epoch: undefined, expected: 1000 },
	{ name: "zero epoch", epoch: 0, expected: 1000 },
	{ name: "negative epoch", epoch: -1, expected: 1000 },
	{ name: "non-finite epoch", epoch: Number.NaN, expected: 1000 },
	{ name: "string epoch", epoch: "600", expected: 1000 },
])("starts cursor capture from $name", ({ epoch, expected }) => {
	const now = vi.spyOn(Date, "now").mockReturnValue(1000);
	try {
		const sender = new EventEmitter();
		mocks.handlers.get("set-recording-state")!({ sender }, true, epoch);
		expect(cursorCaptureSession.startTimeMs).toBe(expected);
		expect(cursorCaptureSession.active).toBe(true);
		expect(mocks.stateChanged).toHaveBeenCalledWith(true);
	} finally {
		now.mockRestore();
	}
});

it.each([
	"render-process-gone",
	"destroyed",
])("stops an in-flight countdown when its renderer emits %s", async (eventName) => {
	const sender = new EventEmitter();
	const starting = mocks.handlers.get("start-native-screen-recording")!(
		{ sender },
		{ id: "screen:1", display_id: "1" },
	);
	await vi.waitFor(() => expect(mocks.startReached).toBe(true));
	sender.emit(eventName, {}, { reason: "crashed" });
	expect(mocks.helper.stdin.write).not.toHaveBeenCalled();
	mocks.releaseStart();
	expect(await starting).toMatchObject({ success: true });
	await vi.waitFor(() =>
		expect(mocks.helper.stdin.write).toHaveBeenCalledExactlyOnceWith("stop\n"),
	);
	await vi.waitFor(async () => expect(await fs.readdir(mocks.directory)).toEqual([]));
	expect(nativeCaptureSession.active).toBe(false);
	expect(mocks.report).not.toHaveBeenCalled();
});

async function startCapture(sender: EventEmitter, options?: Record<string, boolean>) {
	const starting = mocks.handlers.get("start-native-screen-recording")!(
		{ sender },
		{ id: "screen:1", display_id: "1" },
		options,
	);
	await vi.waitFor(() => expect(mocks.startReached).toBe(true));
	mocks.releaseStart();
	expect(await starting).toMatchObject({ success: true });
}

it("saves a started recording once, reports it, and cleans up samplers after renderer loss", async () => {
	const sender = new EventEmitter();
	await startCapture(sender);
	mocks.handlers.get("set-recording-state")!({ sender }, true);
	sender.emit("render-process-gone", {}, { reason: "crashed" });
	sender.emit("destroyed");
	await vi.waitFor(() => expect(mocks.report).toHaveBeenCalledOnce());
	expect(mocks.helper.stdin.write).toHaveBeenCalledExactlyOnceWith("stop\n");
	expect(await fs.readFile(mocks.helper.outputPath, "utf8")).toBe("synthetic capture bytes");
	expect(mocks.stopResources).toHaveBeenCalledOnce();
	expect(mocks.stateChanged).toHaveBeenLastCalledWith(false);
	expect(mocks.report.mock.calls[0]).toEqual([
		expect.objectContaining({ detail: expect.stringContaining(mocks.helper.outputPath) }),
	]);
});

it("deletes a stopped countdown and its sidecars if its renderer dies before deletion", async () => {
	const sender = new EventEmitter();
	await startCapture(sender);
	const sidecar = mocks.helper.outputPath.replace(/\.mp4$/, ".system.m4a");
	await fs.writeFile(sidecar, "audio");
	await mocks.handlers.get("stop-native-screen-recording")!({ sender });
	expect(await fs.readdir(mocks.directory)).toHaveLength(2);
	sender.emit("render-process-gone", {}, { reason: "crashed" });
	await vi.waitFor(async () => expect(await fs.readdir(mocks.directory)).toEqual([]));
	expect(mocks.helper.stdin.write).toHaveBeenCalledExactlyOnceWith("stop\n");
	expect(mocks.report).not.toHaveBeenCalled();
});

it("still tears down browser recording samplers when its renderer is destroyed", () => {
	const sender = new EventEmitter();
	mocks.handlers.get("set-recording-state")!({ sender }, true);
	sender.emit("destroyed");
	expect(mocks.stopResources).toHaveBeenCalledOnce();
	expect(mocks.stateChanged).toHaveBeenLastCalledWith(false);
	expect(mocks.helper.stdin.write).not.toHaveBeenCalled();
});

it("releases samplers when the renderer dies while its Stop is already in flight", async () => {
	const sender = new EventEmitter();
	await startCapture(sender);
	mocks.handlers.get("set-recording-state")!({ sender }, true);
	let finishStop = () => {};
	mocks.stop.mockImplementationOnce(
		() =>
			new Promise<string>((resolve) => {
				finishStop = () => resolve(mocks.helper.outputPath);
			}),
	);
	const stopping = mocks.handlers.get("stop-native-screen-recording")!({ sender });
	expect(nativeCaptureSession.stopRequested).toBe(true);
	sender.emit("render-process-gone", {}, { reason: "crashed" });
	await vi.waitFor(() => expect(mocks.stopResources).toHaveBeenCalledOnce());
	expect(mocks.stateChanged).toHaveBeenLastCalledWith(false);
	finishStop();
	expect(await stopping).toMatchObject({ success: true, path: mocks.helper.outputPath });
	expect(mocks.helper.stdin.write).toHaveBeenCalledExactlyOnceWith("stop\n");
	expect(await fs.readFile(mocks.helper.outputPath, "utf8")).toBe("synthetic capture bytes");
});

// Exercise actual start/stop registration, stdout parsing, crash watcher, manifest I/O
// and reopening. Helper transport/media bytes are controlled; no camera is opened.
it.each([
	"crash",
	"stop",
	"stop-in-flight",
	"countdown",
])("preserves the native webcam offset when reopening after %s", async (mode) => {
	const sender = new EventEmitter();
	const starting = mocks.handlers.get("start-native-screen-recording")!(
		{ sender },
		{ id: "screen:1", display_id: "1" },
		{ captureWebcam: true },
	);
	await vi.waitFor(() => expect(mocks.startReached).toBe(true));
	mocks.helper.stdout.emit(
		"data",
		Buffer.from("WEBCAM_CAPTURE_STARTED Owned synthetic camera\n"),
	);
	mocks.releaseStart();
	expect(await starting).toMatchObject({ success: true, nativeWebcam: true });
	expect(mocks.helper.webcamOutputPath).toBe(
		mocks.helper.outputPath.replace(/\.mp4$/, "-webcam.mp4"),
	);
	if (mode !== "countdown") mocks.handlers.get("set-recording-state")!({ sender }, true);
	let releaseStop = () => {};
	mocks.stop.mockImplementationOnce(async () => {
		if (mode === "stop-in-flight")
			await new Promise<void>((resolve) => {
				releaseStop = resolve;
			});
		await fs.writeFile(mocks.helper.webcamOutputPath!, "owned synthetic webcam bytes");
		mocks.helper.stdout.emit(
			"data",
			Buffer.from(`WEBCAM_OUTPUT ${mocks.helper.webcamOutputPath} OFFSET_MS 350\n`),
		);
		return mocks.helper.outputPath;
	});
	if (mode === "crash") {
		sender.emit("render-process-gone", {}, { reason: "crashed" });
		await vi.waitFor(() => expect(mocks.report).toHaveBeenCalledOnce());
	} else {
		const stopped = mocks.handlers.get("stop-native-screen-recording")!({ sender });
		if (mode === "stop-in-flight") {
			await vi.waitFor(() => expect(mocks.stop).toHaveBeenCalled());
			sender.emit("render-process-gone", {}, { reason: "crashed" });
			releaseStop();
		}
		expect(await stopped).toMatchObject({
			success: true,
			webcamPath: mocks.helper.webcamOutputPath,
			webcamTimeOffsetMs: 350,
		});
	}
	if (mode === "countdown") {
		sender.emit("destroyed");
		await vi.waitFor(async () => expect(await fs.readdir(mocks.directory)).toEqual([]));
		return;
	}
	expect(await resolveRecordingSession(mocks.helper.outputPath)).toMatchObject({
		webcamPath: mocks.helper.webcamOutputPath,
		timeOffsetMs: 350,
	});
});

it("keeps a finished webcam tied to its own capture if the next capture starts during finalization", async () => {
	const sender = new EventEmitter();
	await startCapture(sender, { captureWebcam: true });
	const screenPath = mocks.helper.outputPath;
	const webcamPath = screenPath.replace(/\.mp4$/, "-webcam.mp4");
	await fs.writeFile(webcamPath, "owned synthetic webcam bytes");
	mocks.handlers.get("set-recording-state")!({ sender }, true);
	mocks.stop.mockImplementationOnce(async () => {
		mocks.helper.stdout.emit(
			"data",
			Buffer.from(`WEBCAM_OUTPUT ${webcamPath} OFFSET_MS 350\n`),
		);
		return screenPath;
	});
	let releaseFinalize = () => {};
	let finalizing = false;
	mocks.finalize.mockImplementationOnce(async () => {
		finalizing = true;
		await new Promise<void>((resolve) => {
			releaseFinalize = resolve;
		});
		return { success: true, path: screenPath };
	});
	const stopped = mocks.handlers.get("stop-native-screen-recording")!({ sender });
	await vi.waitFor(() => expect(finalizing).toBe(true));
	mocks.startReached = false;
	await startCapture(new EventEmitter());
	expect(nativeCaptureSession.output).toBe("");
	releaseFinalize();
	expect(await stopped).toMatchObject({ success: true, webcamPath, webcamTimeOffsetMs: 350 });
	expect(await resolveRecordingSession(screenPath)).toMatchObject({
		webcamPath,
		timeOffsetMs: 350,
	});
});

describe("Stop with system and microphone audio", () => {
	async function startAudioCapture(sender: EventEmitter) {
		await startCapture(sender, { capturesSystemAudio: true, capturesMicrophone: true });
		const videoPath = mocks.helper.outputPath;
		const plan = {
			videoPath,
			systemAudioPath: videoPath.replace(/\.mp4$/, ".system.m4a"),
			microphonePath: videoPath.replace(/\.mp4$/, ".mic.m4a"),
		};
		await fs.writeFile(plan.systemAudioPath, "system audio");
		await fs.writeFile(plan.microphonePath, "mic audio");
		mocks.prepareAudio.mockResolvedValue({ artifactsVerified: true, mixPlan: plan });
		return { videoPath, plan };
	}

	const exists = (filePath: string) =>
		fs.access(filePath).then(
			() => true,
			() => false,
		);

	it("returns before the mix, keeps the marker until the mix is in place, and gates readers", async () => {
		const sender = new EventEmitter();
		const { videoPath, plan } = await startAudioCapture(sender);
		let releaseMix = () => {};
		mocks.mixAudio.mockImplementation(
			async (
				_video: string,
				_system: string,
				_mic: string,
				_duration: number | undefined,
				options: { outputPath: string },
			) => {
				await new Promise<void>((resolve) => {
					releaseMix = resolve;
				});
				await fs.writeFile(options.outputPath, "mixed bytes");
				return options.outputPath;
			},
		);

		const stopped = await mocks.handlers.get("stop-native-screen-recording")!({ sender });

		expect(stopped).toMatchObject({ success: true, path: videoPath });
		expect(mocks.prepareAudio).toHaveBeenCalledWith(
			videoPath,
			plan.systemAudioPath,
			plan.microphonePath,
			{ freshRecording: true },
		);
		expect(mocks.finalize).toHaveBeenCalledWith(videoPath, {
			writerCompleted: true,
			keepCaptureMarker: true,
		});
		// The editor opens on the unmixed video and its sidecars.
		expect(await fs.readFile(videoPath, "utf8")).toBe("synthetic capture bytes");
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(true);
		expect(backgroundAudioMixer.isPending(videoPath)).toBe(true);
		expect(mocks.mixAudio).not.toHaveBeenCalled();
		// The mix starts on its own once the editor had time to load (start delay).
		await vi.waitFor(() => expect(mocks.mixAudio).toHaveBeenCalledOnce(), { timeout: 3000 });

		let exportMayRead = false;
		const exportGate = Promise.resolve(
			mocks.handlers.get("wait-for-recording-audio-mix")!({}, videoPath),
		).then((result) => {
			exportMayRead = true;
			return result;
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(exportMayRead).toBe(false);

		releaseMix();
		expect(await exportGate).toMatchObject({ success: true });
		await vi.waitFor(async () =>
			expect(await fs.readFile(videoPath, "utf8")).toBe("mixed bytes"),
		);
		await vi.waitFor(async () =>
			expect(await exists(getCaptureMarkerPath(videoPath))).toBe(false),
		);
		expect(backgroundAudioMixer.isPending(videoPath)).toBe(false);
		expect(await fs.readFile(plan.microphonePath, "utf8")).toBe("mic audio");
	});

	it("keeps the recording, its sidecars and the marker when the background mix fails", async () => {
		const sender = new EventEmitter();
		const { videoPath, plan } = await startAudioCapture(sender);
		mocks.mixAudio.mockRejectedValue(new Error("ffmpeg failed"));

		expect(await mocks.handlers.get("stop-native-screen-recording")!({ sender })).toMatchObject(
			{ success: true, path: videoPath },
		);
		expect(await mocks.handlers.get("wait-for-recording-audio-mix")!({}, videoPath)).toEqual({
			success: true,
			status: "failed",
		});
		expect(mocks.mixAudio).toHaveBeenCalledTimes(2);
		expect(await fs.readFile(videoPath, "utf8")).toBe("synthetic capture bytes");
		expect(await fs.readFile(plan.systemAudioPath, "utf8")).toBe("system audio");
		expect(await fs.readFile(plan.microphonePath, "utf8")).toBe("mic audio");
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(true);
	});

	it("stops a countdown's mix before deleting it when its renderer dies", async () => {
		const sender = new EventEmitter();
		const { videoPath } = await startAudioCapture(sender);
		let mixSignal: AbortSignal | undefined;
		mocks.mixAudio.mockImplementation(
			async (
				_video: string,
				_system: string,
				_mic: string,
				_duration: number | undefined,
				options: { outputPath: string; signal: AbortSignal },
			) => {
				mixSignal = options.signal;
				// Like ffmpeg run with this signal: killed whenever the abort comes.
				const killed = new Promise((_resolve, reject) => {
					if (options.signal.aborted) reject(options.signal.reason);
					options.signal.addEventListener("abort", () => reject(options.signal.reason));
				});
				killed.catch(() => undefined);
				await fs.writeFile(options.outputPath, "partial mix");
				await killed;
			},
		);
		await mocks.handlers.get("stop-native-screen-recording")!({ sender });
		await vi.waitFor(() => expect(mocks.mixAudio).toHaveBeenCalledOnce(), { timeout: 3000 });

		sender.emit("render-process-gone", {}, { reason: "crashed" });

		await vi.waitFor(async () => expect(await fs.readdir(mocks.directory)).toEqual([]));
		expect(mixSignal?.aborted).toBe(true);
		expect(backgroundAudioMixer.isPending(videoPath)).toBe(false);
	});
});
