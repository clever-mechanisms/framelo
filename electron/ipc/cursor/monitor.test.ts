import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { spawn, ensureNativeCursorMonitorBinary, recordKeyboardTransition } = vi.hoisted(() => ({
	spawn: vi.fn(),
	ensureNativeCursorMonitorBinary: vi.fn(),
	recordKeyboardTransition: vi.fn(),
}));

vi.mock("node:child_process", () => ({ spawn }));
vi.mock("../../appPaths", () => ({ USER_DATA_PATH: "/unused-test-profile" }));
vi.mock("../paths/binaries", () => ({
	ensureNativeCursorMonitorBinary,
}));
vi.mock("./interaction", () => ({
	recordCursorMouseDown: vi.fn(),
	recordCursorMouseUp: vi.fn(),
	recordKeyboardTransition,
}));

import { ipcState } from "../../ipcCore/state";
import { cursorCaptureSession } from "./captureSession";
import { startKeystrokeCapture, stopKeystrokeCapture } from "./keystrokes";
import { startNativeCursorMonitor, stopNativeCursorMonitor } from "./monitor";

function createFakeProcess() {
	const proc = Object.assign(new EventEmitter(), {
		stdin: { write: vi.fn() },
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		kill: vi.fn(),
	});
	return proc;
}

beforeEach(() => {
	vi.useFakeTimers();
	spawn.mockReset().mockImplementation(() => createFakeProcess());
	ensureNativeCursorMonitorBinary.mockReset();
	cursorCaptureSession.end();
	stopNativeCursorMonitor();
});

afterEach(() => {
	stopNativeCursorMonitor();
	cursorCaptureSession.end();
	vi.useRealTimers();
});

function deferredBinaryPath() {
	let resolve: (value: string) => void = () => undefined;
	ensureNativeCursorMonitorBinary.mockImplementation(
		() =>
			new Promise<string>((done) => {
				resolve = done;
			}),
	);
	return (value: string) => resolve(value);
}

it("does not spawn the helper when recording stops while the binary is resolving", async () => {
	const resolveBinary = deferredBinaryPath();
	cursorCaptureSession.begin(Date.now());
	const starting = startNativeCursorMonitor();

	cursorCaptureSession.end();
	stopNativeCursorMonitor();
	resolveBinary("/helper");
	await starting;

	expect(spawn).not.toHaveBeenCalled();
	expect(ipcState.nativeCursorMonitorProcess).toBeNull();
});

it("only lets the newest start spawn a helper", async () => {
	const resolveFirst = deferredBinaryPath();
	cursorCaptureSession.begin(Date.now());
	const first = startNativeCursorMonitor();
	const resolveSecond = deferredBinaryPath();
	const second = startNativeCursorMonitor();

	resolveSecond("/helper");
	await second;
	resolveFirst("/helper");
	await first;

	expect(spawn).toHaveBeenCalledTimes(1);
	expect(ipcState.nativeCursorMonitorProcess).not.toBeNull();
});

it("spawns the helper while recording is still active", async () => {
	ensureNativeCursorMonitorBinary.mockResolvedValue("/helper");
	cursorCaptureSession.begin(Date.now());
	await startNativeCursorMonitor();

	expect(spawn).toHaveBeenCalledExactlyOnceWith("/helper", [], {
		stdio: ["pipe", "pipe", "pipe"],
	});
	expect(ipcState.nativeCursorMonitorProcess).not.toBeNull();
});

async function startActiveHelper() {
	ensureNativeCursorMonitorBinary.mockResolvedValue("/helper");
	cursorCaptureSession.begin(Date.now());
	await startNativeCursorMonitor();
	return spawn.mock.results.at(-1)?.value as ReturnType<typeof createFakeProcess>;
}

it("recovers cursor state after an unexpected helper exit", async () => {
	const first = await startActiveHelper();
	first.stdout.emit("data", Buffer.from("STATE:text\n"));
	expect(ipcState.currentCursorVisualType).toBe("text");
	first.emit("close", 23, null);
	expect(ipcState.currentCursorVisualType).toBe("arrow");

	await vi.advanceTimersByTimeAsync(499);
	expect(spawn).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(spawn).toHaveBeenCalledTimes(2);
	const replacement = spawn.mock.results.at(-1)?.value;
	replacement.stdout.emit("data", Buffer.from("STATE:pointer\n"));
	expect(ipcState.currentCursorVisualType).toBe("pointer");
});

it("cancels a pending respawn when capture stops", async () => {
	const first = await startActiveHelper();
	first.emit("close", 23, null);
	stopNativeCursorMonitor();
	cursorCaptureSession.end();
	await vi.advanceTimersByTimeAsync(20_000);
	expect(spawn).toHaveBeenCalledTimes(1);
	expect(ipcState.nativeCursorMonitorProcess).toBeNull();
});

it("does not retry when capture becomes inactive before the retry fires", async () => {
	const first = await startActiveHelper();
	first.emit("close", 23, null);
	cursorCaptureSession.end();
	await vi.advanceTimersByTimeAsync(500);
	expect(spawn).toHaveBeenCalledTimes(1);
});

it("cancels a respawn whose binary lookup finishes after stop", async () => {
	const first = await startActiveHelper();
	first.emit("close", 23, null);
	const resolveBinary = deferredBinaryPath();
	await vi.advanceTimersByTimeAsync(500);
	expect(ensureNativeCursorMonitorBinary).toHaveBeenCalledTimes(2);
	stopNativeCursorMonitor();
	resolveBinary("/late-helper");
	await vi.advanceTimersByTimeAsync(0);
	expect(spawn).toHaveBeenCalledTimes(1);
	expect(ipcState.nativeCursorMonitorProcess).toBeNull();
});

it("ignores an old helper closing after a newer start was stopped", async () => {
	const old = await startActiveHelper();
	await startNativeCursorMonitor();
	const current = spawn.mock.results.at(-1)?.value;
	stopNativeCursorMonitor();
	old.emit("close", 23, null);
	current.emit("close", 0, null);
	await vi.advanceTimersByTimeAsync(20_000);
	expect(spawn).toHaveBeenCalledTimes(2);
	expect(ipcState.nativeCursorMonitorProcess).toBeNull();
});

it("does not let an old close interrupt a newer pending binary lookup", async () => {
	const old = await startActiveHelper();
	const resolveBinary = deferredBinaryPath();
	const starting = startNativeCursorMonitor();
	old.emit("close", 23, null);
	await vi.advanceTimersByTimeAsync(1000);
	expect(ensureNativeCursorMonitorBinary).toHaveBeenCalledTimes(2);
	resolveBinary("/new-helper");
	await starting;
	expect(spawn).toHaveBeenCalledTimes(2);
	expect(ipcState.nativeCursorMonitorProcess).toBe(spawn.mock.results.at(-1)?.value);
});

it("retries once when a helper emits error followed by close", async () => {
	const first = await startActiveHelper();
	first.emit("error", new Error("Owned helper failure"));
	first.emit("close", -1, null);
	await vi.advanceTimersByTimeAsync(500);
	expect(spawn).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(1000);
	expect(spawn).toHaveBeenCalledTimes(2);
});

it("bounds repeated crashes and resets the ladder for a new recording", async () => {
	await startActiveHelper();
	for (const delayMs of [500, 1000, 2000, 4000, 8000]) {
		spawn.mock.results.at(-1)?.value.emit("close", 23, null);
		await vi.advanceTimersByTimeAsync(delayMs);
	}
	expect(spawn).toHaveBeenCalledTimes(6);
	spawn.mock.results.at(-1)?.value.emit("close", 23, null);
	await vi.advanceTimersByTimeAsync(20_000);
	expect(spawn).toHaveBeenCalledTimes(6);

	await startNativeCursorMonitor();
	spawn.mock.results.at(-1)?.value.emit("close", 23, null);
	await vi.advanceTimersByTimeAsync(500);
	expect(spawn).toHaveBeenCalledTimes(8);
});

it("resets the backoff after the replacement runs healthily", async () => {
	const first = await startActiveHelper();
	first.emit("close", 23, null);
	await vi.advanceTimersByTimeAsync(500);
	await vi.advanceTimersByTimeAsync(10_000);
	spawn.mock.results.at(-1)?.value.emit("close", 23, null);
	await vi.advanceTimersByTimeAsync(500);
	expect(spawn).toHaveBeenCalledTimes(3);
});

it("asks the helper to tap the keyboard only when keystroke recording is on", async () => {
	ensureNativeCursorMonitorBinary.mockResolvedValue("/helper");
	cursorCaptureSession.begin(Date.now());
	startKeystrokeCapture(true);
	try {
		await startNativeCursorMonitor();
	} finally {
		stopKeystrokeCapture();
	}

	expect(spawn).toHaveBeenCalledExactlyOnceWith("/helper", ["--keyboard"], {
		stdio: ["pipe", "pipe", "pipe"],
	});
});

it("forwards key lines from the helper as key transitions", async () => {
	recordKeyboardTransition.mockReset();
	const helper = await startActiveHelper();
	helper.stdout.emit("data", Buffer.from("KEY:down:0:256\nKEY:fla"));
	helper.stdout.emit("data", Buffer.from(`gs:57:${0x10000}\nSTATE:text\n`));

	expect(recordKeyboardTransition.mock.calls.map(([transition]) => transition)).toEqual([
		{ type: "down", code: "KeyA", modifiers: [], rawCode: 0 },
		{ type: "down", code: "CapsLock", modifiers: [], rawCode: 57 },
		{ type: "up", code: "CapsLock", modifiers: [], rawCode: 57 },
	]);
	expect(ipcState.currentCursorVisualType).toBe("text");
});
