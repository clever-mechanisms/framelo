import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	send: vi.fn(),
	helper: null as unknown as EventEmitter & {
		stdout: EventEmitter;
		stderr: EventEmitter;
		stdin: { write: ReturnType<typeof vi.fn> };
		kill: ReturnType<typeof vi.fn>;
	},
}));
vi.mock("electron", () => ({
	app: { getName: () => "Framelo", getPath: () => "/unused-test-profile" },
	BrowserWindow: {
		getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }],
	},
	desktopCapturer: { getSources: async () => [] },
	systemPreferences: { getMediaAccessStatus: () => "granted" },
}));
vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:child_process")>()),
	spawn: () => mocks.helper,
}));
vi.mock("../../appPaths", () => ({ USER_DATA_PATH: "/unused-test-profile" }));
vi.mock("../countdown", () => ({}));
vi.mock("../paths/binaries", () => ({
	ensureNativeCaptureHelperBinary: async () => "/helper",
	getNativeCaptureHelperBinaryPath: () => "/helper",
}));
vi.mock("../../ipcCore/utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../ipcCore/utils")>()),
	getRecordingsDir: async () => "/unused-recordings",
}));
vi.mock("./diagnostics", () => ({ recordNativeCaptureDiagnostics: vi.fn() }));
vi.mock("./mac", () => ({}));
vi.mock("./nativeCaptureStop", () => ({}));
vi.mock("./unfinishedRecordings", () => ({
	writeCaptureMarker: async () => {},
	clearCaptureMarker: async () => {},
}));

import { NativeCaptureSession } from "./nativeCaptureSession";

const SCREEN = { id: "screen:1", name: "Screen", display_id: "1" };

/** A session whose helper printed "Recording started". */
async function recordingSession() {
	const session = new NativeCaptureSession();
	const starting = session.start(SCREEN, undefined, null);
	await vi.waitFor(() => expect(mocks.helper.stdout.listenerCount("data")).toBe(2));
	mocks.helper.stdout.emit("data", Buffer.from("Recording started 1700000000000\n"));
	expect(await starting).toMatchObject({ success: true, captureStartedAtMs: 1700000000000 });
	return session;
}

describe("NativeCaptureSession helper exit", () => {
	beforeEach(() => {
		mocks.send.mockClear();
		mocks.helper = Object.assign(new EventEmitter(), {
			stdout: new EventEmitter(),
			stderr: new EventEmitter(),
			stdin: { write: vi.fn() },
			kill: vi.fn(),
		});
	});

	it("reports a stopped stream to the renderer with its actual error", async () => {
		const session = await recordingSession();
		mocks.helper.stderr.emit(
			"data",
			Buffer.from("STREAM_STOPPED: Screen capture permission was revoked\n"),
		);
		mocks.helper.emit("close", 1);

		expect(mocks.send).toHaveBeenCalledWith("recording-interrupted", {
			reason: "stream-stopped",
			message: "Screen capture permission was revoked",
		});
		expect(session).toMatchObject({ active: false, process: null, targetPath: null });
	});

	it("ignores an expected process close after a manual stop", async () => {
		const session = await recordingSession();
		session.requestStop();
		mocks.helper.stderr.emit("data", Buffer.from("STREAM_STOPPED: late stream error\n"));
		mocks.helper.emit("close", 0);

		expect(mocks.send).not.toHaveBeenCalled();
		expect(session).toMatchObject({ active: true, process: null });
		expect(session.targetPath).not.toBeNull();
	});

	it("fails the start, without an interruption, when the helper exits before recording", async () => {
		const session = new NativeCaptureSession();
		const starting = session.start(SCREEN, undefined, null);
		await vi.waitFor(() => expect(mocks.helper.stdout.listenerCount("data")).toBe(2));
		mocks.helper.stderr.emit("data", Buffer.from("SCStream failed to start\n"));
		mocks.helper.emit("exit", 1);
		mocks.helper.emit("close", 1);

		expect(await starting).toMatchObject({
			success: false,
			error: "Error: SCStream failed to start",
		});
		expect(mocks.helper.kill).toHaveBeenCalledOnce();
		expect(mocks.send).not.toHaveBeenCalled();
		expect(session).toMatchObject({ active: false, process: null, targetPath: null });
	});

	it("keeps the specific window-unavailable reason when both markers exist", async () => {
		await recordingSession();
		mocks.helper.stderr.emit(
			"data",
			Buffer.from("WINDOW_UNAVAILABLE\nSTREAM_STOPPED: window closed\n"),
		);
		mocks.helper.emit("close", 1);

		expect(mocks.send).toHaveBeenCalledWith("recording-interrupted", {
			reason: "window-unavailable",
			message: "The selected window is no longer capturable. Please reselect a window.",
		});
	});

	it("refuses a second start while a helper runs", async () => {
		const session = await recordingSession();
		await expect(session.start(SCREEN, undefined, null)).resolves.toEqual({
			success: false,
			message: "A native screen recording is already active.",
		});
	});
});
