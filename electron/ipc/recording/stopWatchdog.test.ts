import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchStoppingProcess } from "./stopWatchdog";

function createProcess() {
	return {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
		kill: vi.fn(() => true),
	};
}

const options = {
	label: "helper",
	idleTimeoutMs: 60_000,
	killGraceMs: 5_000,
	progressPollMs: 2_000,
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it("terminates, then kills, then gives up on a helper that stays idle", async () => {
	const proc = createProcess();
	const onGiveUp = vi.fn();
	const watchdog = watchStoppingProcess(proc, options, onGiveUp);

	await vi.advanceTimersByTimeAsync(59_999);
	expect(proc.kill).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(2_000);
	expect(watchdog.timedOut).toBe(true);
	expect(proc.kill).toHaveBeenCalledExactlyOnceWith("SIGTERM");

	await vi.advanceTimersByTimeAsync(5_000);
	expect(proc.kill).toHaveBeenLastCalledWith("SIGKILL");
	expect(onGiveUp).not.toHaveBeenCalled();

	await vi.advanceTimersByTimeAsync(5_000);
	expect(onGiveUp).toHaveBeenCalledOnce();
});

it("keeps a helper alive while it is still writing output", async () => {
	const proc = createProcess();
	const onGiveUp = vi.fn();
	watchStoppingProcess(proc, options, onGiveUp);

	for (let elapsed = 0; elapsed < 300_000; elapsed += 30_000) {
		await vi.advanceTimersByTimeAsync(30_000);
		proc.stderr.emit("data", Buffer.from("draining"));
	}
	expect(proc.kill).not.toHaveBeenCalled();
	expect(onGiveUp).not.toHaveBeenCalled();
});

it("keeps a quiet helper alive while its output files grow", async () => {
	const proc = createProcess();
	let size = 0;
	const getFileSize = vi.fn(async () => {
		size += 1024;
		return size;
	});
	watchStoppingProcess(
		proc,
		{ ...options, progressPaths: ["/out.mp4", null, "/out.mp4"], getFileSize },
		vi.fn(),
	);

	await vi.advanceTimersByTimeAsync(600_000);
	expect(proc.kill).not.toHaveBeenCalled();
	expect(getFileSize).toHaveBeenCalledWith("/out.mp4");
	expect(getFileSize.mock.calls.every(([filePath]) => filePath === "/out.mp4")).toBe(true);
});

it("treats files that stop growing as idle", async () => {
	const proc = createProcess();
	watchStoppingProcess(
		proc,
		{ ...options, progressPaths: ["/out.mp4"], getFileSize: async () => 4096 },
		vi.fn(),
	);

	await vi.advanceTimersByTimeAsync(62_000);
	expect(proc.kill).toHaveBeenCalledWith("SIGTERM");
});

it("does nothing after it is disposed", async () => {
	const proc = createProcess();
	const onGiveUp = vi.fn();
	const watchdog = watchStoppingProcess(proc, options, onGiveUp);
	watchdog.dispose();

	await vi.advanceTimersByTimeAsync(600_000);
	expect(proc.kill).not.toHaveBeenCalled();
	expect(onGiveUp).not.toHaveBeenCalled();
	expect(proc.stdout.listenerCount("data")).toBe(0);
});
