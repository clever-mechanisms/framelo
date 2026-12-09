import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipcState, setLastNativeCaptureDiagnostics } from "../../ipcCore/state";
import { backgroundAudioMixer } from "./backgroundAudioMix";
import {
	discardNativeMacCaptureOutput,
	finalizeStoredVideo,
	inheritedMacCaptureDiagnostics,
	recoverNativeMacCaptureOutput,
} from "./mac";
import { waitForNativeCaptureStart, waitForNativeCaptureStop } from "./nativeCaptureHelper";
import { NativeCaptureSession, type NativeCaptureView } from "./nativeCaptureSession";

vi.mock("electron", () => ({
	app: {
		getPath: () => os.tmpdir(),
	},
	BrowserWindow: {
		getAllWindows: () => [],
	},
}));

/** A session tracking a capture that writes these files. */
function capturing(outputPath: string, systemAudioOutputPath: string | null = null) {
	const session = new NativeCaptureSession();
	session.begin({
		outputPath,
		systemAudioOutputPath,
		microphoneOutputPath: null,
		webcamOutputPath: null,
	});
	return session;
}

/** A capture that still records, or whose helper still runs. */
function runningCapture(mode: string, targetPath: string): NativeCaptureView {
	return {
		active: mode === "recording",
		process: mode === "recording" ? null : ({} as NonNullable<NativeCaptureView["process"]>),
		output: "",
		targetPath,
		systemAudioPath: null,
		microphonePath: null,
	};
}

async function exists(filePath: string) {
	return fs
		.access(filePath)
		.then(() => true)
		.catch(() => false);
}

describe("discardNativeMacCaptureOutput", () => {
	let root: string;
	let session: NativeCaptureSession;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-mac-discard-"));
		session = new NativeCaptureSession();
		setLastNativeCaptureDiagnostics(null);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it("deletes the interrupted video, its audio sidecars and cursor telemetry", async () => {
		const videoPath = path.join(root, "recording-1.mp4");
		const systemAudioPath = path.join(root, "recording-1.system.m4a");
		const microphonePath = path.join(root, "recording-1.mic.m4a");
		const telemetryPath = `${videoPath}.cursor.json`;
		const activityPath = `${videoPath}.activity.json`;
		for (const filePath of [
			videoPath,
			systemAudioPath,
			microphonePath,
			telemetryPath,
			activityPath,
		]) {
			await fs.writeFile(filePath, "data");
		}
		setLastNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "start",
			timestamp: new Date().toISOString(),
			outputPath: videoPath,
			systemAudioPath,
			microphonePath,
		});

		await expect(session.discard()).resolves.toBe(true);

		for (const filePath of [
			videoPath,
			systemAudioPath,
			microphonePath,
			telemetryPath,
			activityPath,
		]) {
			expect(await exists(filePath)).toBe(false);
		}
	});

	it("forgets the discarded capture so it cannot be recovered afterwards", async () => {
		const videoPath = path.join(root, "recording-1.mp4");
		await fs.writeFile(videoPath, "data");
		setLastNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "start",
			timestamp: new Date().toISOString(),
			outputPath: videoPath,
		});

		await expect(session.discard()).resolves.toBe(true);

		expect(ipcState.lastNativeCaptureDiagnostics).toBeNull();
		await expect(session.recover()).resolves.toBeNull();
	});

	it("prefers the active capture paths over older diagnostics", async () => {
		const videoPath = path.join(root, "recording-2.mp4");
		const olderVideoPath = path.join(root, "recording-1.mp4");
		const olderAudioPath = path.join(root, "recording-1.system.m4a");
		await fs.writeFile(olderAudioPath, "old audio");
		await fs.writeFile(videoPath, "data");
		await fs.writeFile(olderVideoPath, "data");
		session = capturing(videoPath);
		setLastNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "start",
			timestamp: new Date().toISOString(),
			outputPath: olderVideoPath,
			systemAudioPath: olderAudioPath,
		});

		await expect(session.discard()).resolves.toBe(true);

		expect(await exists(videoPath)).toBe(false);
		expect(await exists(olderVideoPath)).toBe(true);
		expect(await exists(olderAudioPath)).toBe(true);
		expect(session.targetPath).toBeNull();
	});

	it.each(["recording", "helper-running"])("refuses discard while %s", async (mode) => {
		const videoPath = path.join(root, "recording-active.mp4");
		await fs.writeFile(videoPath, "active capture");
		await expect(
			discardNativeMacCaptureOutput(runningCapture(mode, videoPath)),
		).resolves.toBeNull();
		expect(await fs.readFile(videoPath, "utf8")).toBe("active capture");
	});

	it.each(["recording", "helper-running"])("refuses recovery while %s", async (mode) => {
		const videoPath = path.join(root, "recording-active.mp4");
		const systemAudioPath = path.join(root, "recording-active.system.m4a");
		await fs.writeFile(videoPath, "unfinished video");
		await fs.writeFile(systemAudioPath, "unfinished audio");

		await expect(
			recoverNativeMacCaptureOutput(runningCapture(mode, videoPath)),
		).resolves.toBeNull();

		expect(await fs.readFile(videoPath, "utf8")).toBe("unfinished video");
		expect(await fs.readFile(systemAudioPath, "utf8")).toBe("unfinished audio");
		expect(ipcState.lastNativeCaptureDiagnostics).toBeNull();
	});

	it("does not clear a capture started while old files were being deleted", async () => {
		const oldPath = path.join(root, "recording-old.mp4");
		const newPath = path.join(root, "recording-new.mp4");
		await fs.writeFile(oldPath, "old");
		await fs.writeFile(newPath, "new");
		session = capturing(oldPath);
		const newDiagnostics = {
			backend: "mac-screencapturekit" as const,
			phase: "start" as const,
			timestamp: new Date().toISOString(),
			outputPath: newPath,
		};
		const remove = fs.rm.bind(fs);
		const spy = vi.spyOn(fs, "rm").mockImplementationOnce(async (...args) => {
			session.begin({
				outputPath: newPath,
				systemAudioOutputPath: null,
				microphoneOutputPath: null,
				webcamOutputPath: null,
			});
			setLastNativeCaptureDiagnostics(newDiagnostics);
			await remove(...args);
		});
		try {
			await expect(session.discard()).resolves.toBe(true);
			expect(session.targetPath).toBe(newPath);
			expect(ipcState.lastNativeCaptureDiagnostics).toBe(newDiagnostics);
			expect(await exists(newPath)).toBe(true);
		} finally {
			spy.mockRestore();
		}
	});

	it("ignores diagnostics from another capture backend", async () => {
		const videoPath = path.join(root, "recording-1.mp4");
		await fs.writeFile(videoPath, "data");
		setLastNativeCaptureDiagnostics({
			backend: "ffmpeg",
			phase: "start",
			timestamp: new Date().toISOString(),
			outputPath: videoPath,
		});

		await expect(session.discard()).resolves.toBe(false);
		expect(await exists(videoPath)).toBe(true);
	});

	it("succeeds when sidecars were never written", async () => {
		const videoPath = path.join(root, "recording-1.mp4");
		await fs.writeFile(videoPath, "data");
		setLastNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "start",
			timestamp: new Date().toISOString(),
			outputPath: videoPath,
			systemAudioPath: path.join(root, "recording-1.system.m4a"),
		});

		await expect(session.discard()).resolves.toBe(true);
		expect(await exists(videoPath)).toBe(false);
	});

	it("stops the capture's background audio mix and deletes its staging files", async () => {
		const videoPath = path.join(root, "recording-1.mp4");
		const stagedPath = `${videoPath}.mix-4d2a.tmp`;
		await fs.writeFile(videoPath, "data");
		await fs.writeFile(stagedPath, "partial mix");
		setLastNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "stop",
			timestamp: new Date().toISOString(),
			outputPath: videoPath,
		});
		const mix = backgroundAudioMixer.reserve(videoPath);
		mix.start({ videoPath, systemAudioPath: videoPath, microphonePath: videoPath });
		expect(backgroundAudioMixer.isPending(videoPath)).toBe(true);

		await expect(session.discard()).resolves.toBe(true);

		expect(backgroundAudioMixer.isPending(videoPath)).toBe(false);
		expect(await exists(videoPath)).toBe(false);
		expect(await exists(stagedPath)).toBe(false);
		expect(await fs.readdir(root)).toEqual([]);
	});
});

describe("native readiness timestamp", () => {
	it.each([
		"Recording started",
		"Recording started 1700",
		"Recording started 1700000000123",
	])("waits for the complete timestamp line after %s", async (prefix) => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
		const ready = waitForNativeCaptureStart(
			child as Parameters<typeof waitForNativeCaptureStart>[0],
			{ output: "" },
		);
		let resolved = false;
		void ready.then(() => {
			resolved = true;
		});
		child.stdout.emit("data", Buffer.from(prefix));
		await Promise.resolve();
		expect(resolved).toBe(false);
		child.stdout.emit(
			"data",
			Buffer.from("Recording started 1700000000123\n".slice(prefix.length)),
		);
		await expect(ready).resolves.toBe(1700000000123);
		expect(child.stdout.listenerCount("data")).toBe(0);
	});

	it("ignores a readiness phrase embedded in a diagnostic line", async () => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
		const ready = waitForNativeCaptureStart(
			child as Parameters<typeof waitForNativeCaptureStart>[0],
			{ output: "" },
		);
		child.stdout.emit("data", Buffer.from("diagnostic: Recording started 99\n"));
		child.stdout.emit("data", Buffer.from("Recording started 1700000000123\r\n"));
		await expect(ready).resolves.toBe(1700000000123);
	});

	it("rejects a truncated readiness line when the helper exits", async () => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
		const ready = waitForNativeCaptureStart(
			child as Parameters<typeof waitForNativeCaptureStart>[0],
			{ output: "" },
		);
		const rejected = expect(ready).rejects.toThrow("exited before recording started");
		child.stdout.emit("data", Buffer.from("Recording started 1700"));
		child.emit("exit", 1);
		await rejected;
		expect(child.stdout.listenerCount("data")).toBe(0);
	});

	it("captures the complete readiness marker time before later IPC delivery", async () => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
		const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
		try {
			const ready = waitForNativeCaptureStart(
				child as Parameters<typeof waitForNativeCaptureStart>[0],
				{ output: "" },
			);
			child.stdout.emit("data", Buffer.from("Recording sta"));
			clock.mockReturnValue(1125);
			child.stdout.emit("data", Buffer.from("rted\n"));
			clock.mockReturnValue(1500);
			await expect(ready).resolves.toBe(1125);
			expect(child.stdout.listenerCount("data")).toBe(0);
			expect(child.listenerCount("error")).toBe(0);
			expect(child.listenerCount("exit")).toBe(0);
		} finally {
			clock.mockRestore();
		}
	});

	it("does not return a start time when the native process fails first", async () => {
		const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
		const failure = new Error("native process failed");
		const ready = waitForNativeCaptureStart(
			child as Parameters<typeof waitForNativeCaptureStart>[0],
			{ output: "" },
		);
		const rejected = expect(ready).rejects.toBe(failure);
		child.emit("error", failure);
		await rejected;
		expect(child.stdout.listenerCount("data")).toBe(0);
	});
});

describe("finalizeStoredVideo", () => {
	let root: string;

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-mac-finalize-"));
		setLastNativeCaptureDiagnostics(null);
	});

	afterEach(async () => {
		await fs.rm(root, { recursive: true, force: true });
		setLastNativeCaptureDiagnostics(null);
	});

	it("records an unplayable ScreenCaptureKit output as a failed stop of the same capture", async () => {
		const videoPath = path.join(root, "recording-1.mp4");
		await fs.writeFile(videoPath, "");
		setLastNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "start",
			timestamp: new Date().toISOString(),
			sourceId: "window:42:0",
			sourceType: "window",
			displayId: 2,
			helperPath: "/helpers/capture",
			osRelease: "25.0.0",
			supported: true,
			helperExists: true,
			microphonePath: "/tmp/mic.wav",
		});

		await expect(finalizeStoredVideo(videoPath)).rejects.toThrow("Recorded output is empty");

		expect(ipcState.lastNativeCaptureDiagnostics).toMatchObject({
			backend: "mac-screencapturekit",
			phase: "stop",
			sourceId: "window:42:0",
			sourceType: "window",
			displayId: 2,
			helperPath: "/helpers/capture",
			osRelease: "25.0.0",
			supported: true,
			helperExists: true,
			outputPath: videoPath,
			systemAudioPath: null,
			microphonePath: "/tmp/mic.wav",
			fileSizeBytes: 0,
			error: expect.stringContaining("Recorded output is empty"),
		});
	});
});

describe("inheritedMacCaptureDiagnostics", () => {
	it("describes an unknown source when the capture's start was never recorded", () => {
		expect(inheritedMacCaptureDiagnostics(null)).toEqual({
			sourceId: null,
			sourceType: "unknown",
			displayId: null,
			helperPath: null,
			osRelease: undefined,
			supported: undefined,
			helperExists: undefined,
		});
	});
});

describe("waitForNativeCaptureStop", () => {
	function stoppingHelper() {
		const helper = Object.assign(new EventEmitter(), {
			stdout: new EventEmitter(),
			stderr: new EventEmitter(),
			kill: () => {
				setImmediate(() => helper.emit("close", null));
				return true;
			},
		});
		return helper;
	}

	const session = { output: "", targetPath: "/rec/target.mov" };

	function waitForStop(helper: ReturnType<typeof stoppingHelper>, idleTimeoutMs = 60_000) {
		return waitForNativeCaptureStop(
			helper as unknown as Parameters<typeof waitForNativeCaptureStop>[0],
			session,
			{ idleTimeoutMs, progressPollMs: 60_000 },
		);
	}

	beforeEach(() => {
		session.output = "";
	});

	it("prefers the output path the helper reported", async () => {
		const helper = stoppingHelper();
		const stopped = waitForStop(helper);
		session.output = "Finalizing\nRecording stopped. Output path: /rec/actual.mov \n";
		helper.emit("close", 1);

		await expect(stopped).resolves.toBe("/rec/actual.mov");
	});

	it("falls back to the requested target only after a clean exit", async () => {
		const clean = stoppingHelper();
		const cleanStop = waitForStop(clean);
		clean.emit("close", 0);
		await expect(cleanStop).resolves.toBe("/rec/target.mov");

		const crashed = stoppingHelper();
		const crashedStop = waitForStop(crashed);
		crashed.emit("close", 6);
		await expect(crashedStop).rejects.toThrow("Native capture helper exited with code 6");

		session.output = "SCStream error: display disconnected";
		const failed = stoppingHelper();
		const failedStop = waitForStop(failed);
		failed.emit("close", 1);
		await expect(failedStop).rejects.toThrow("SCStream error: display disconnected");
	});

	it("reports a helper the watchdog had to terminate, with its output", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		session.output = "Writing moov atom";

		await expect(waitForStop(stoppingHelper(), 0)).rejects.toThrow(
			"stopped making progress while finalizing and was terminated: Writing moov atom",
		);
	});
});
