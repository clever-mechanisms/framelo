import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { exec, state } = vi.hoisted(() => {
	const state = {
		selectedSource: null as { id: string; name: string } | null,
		cachedNativeMacWindowSources: null as unknown,
		cachedNativeMacWindowSourcesAtMs: 0,
	};
	return { exec: vi.fn(), state };
});

vi.mock("node:child_process", () => ({ execFile: exec }));
vi.mock("node:util", () => ({ promisify: () => exec }));
vi.mock("../../appPaths", () => ({ USER_DATA_PATH: "/unused-test-profile" }));
vi.mock("../paths/binaries", () => ({
	ensureNativeWindowListBinary: vi.fn(async () => "/window-list"),
}));
vi.mock("../../ipcCore/state", () => ({
	ipcState: {
		get selectedSource() {
			return state.selectedSource;
		},
		get cachedNativeMacWindowSources() {
			return state.cachedNativeMacWindowSources;
		},
		get cachedNativeMacWindowSourcesAtMs() {
			return state.cachedNativeMacWindowSourcesAtMs;
		},
	},
	setCachedNativeMacWindowSources: (value: unknown) => {
		state.cachedNativeMacWindowSources = value;
	},
	setCachedNativeMacWindowSourcesAtMs: (value: number) => {
		state.cachedNativeMacWindowSourcesAtMs = value;
	},
}));
vi.mock("../../ipcCore/utils", () => ({
	parseWindowId: (id: string) =>
		id?.startsWith("window:") ? Number(id.split(":")[1]) || null : null,
}));

import {
	attachTrackedWindowBoundsStream,
	parseWindowBoundsLine,
	resumeWindowBoundsCapture,
	startWindowBoundsCapture,
	stopWindowBoundsCapture,
	suspendWindowBoundsCapture,
	WINDOW_BOUNDS_POLL_INTERVAL_MS,
} from "./bounds";
import { cursorCaptureSession } from "./captureSession";

import { configureTrackedWindowStream } from "./trackedWindowStream";

const windowListing = JSON.stringify([
	{ id: "window:42:0", name: "Editor", x: 10, y: 20, width: 300, height: 200 },
]);

function deferredListing() {
	const pending: Array<(value: { stdout: string }) => void> = [];
	exec.mockImplementation(
		() =>
			new Promise<{ stdout: string }>((resolve) => {
				pending.push(resolve);
			}),
	);
	return pending;
}

beforeEach(() => {
	vi.useFakeTimers();
	exec.mockReset();
	state.selectedSource = { id: "window:42:0", name: "Editor" };
	cursorCaptureSession.setWindowBounds(null);
	state.cachedNativeMacWindowSources = null;
	state.cachedNativeMacWindowSourcesAtMs = 0;
});

afterEach(() => {
	stopWindowBoundsCapture();
	vi.useRealTimers();
});

it("polls macOS window bounds about once a second and never overlaps lookups", async () => {
	const pending = deferredListing();
	startWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(0);
	expect(exec).toHaveBeenCalledTimes(1);

	// The first lookup is still running, so later ticks are skipped.
	await vi.advanceTimersByTimeAsync(WINDOW_BOUNDS_POLL_INTERVAL_MS * 3);
	expect(exec).toHaveBeenCalledTimes(1);

	pending[0]({ stdout: windowListing });
	await vi.advanceTimersByTimeAsync(0);
	expect(cursorCaptureSession.windowBounds).toEqual({ x: 10, y: 20, width: 300, height: 200 });

	await vi.advanceTimersByTimeAsync(WINDOW_BOUNDS_POLL_INTERVAL_MS - 1);
	expect(exec).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(exec).toHaveBeenCalledTimes(2);

	pending[1]({ stdout: windowListing });
	await vi.advanceTimersByTimeAsync(0);
});

it("ignores lookups that finish after capture stopped", async () => {
	const pending = deferredListing();
	startWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(0);
	stopWindowBoundsCapture();

	pending[0]({ stdout: windowListing });
	await vi.advanceTimersByTimeAsync(0);
	expect(cursorCaptureSession.windowBounds).toBeNull();
});

it("stops polling while paused and refreshes bounds on resume", async () => {
	exec.mockResolvedValue({ stdout: windowListing });
	startWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(0);
	expect(exec).toHaveBeenCalledTimes(1);

	suspendWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(WINDOW_BOUNDS_POLL_INTERVAL_MS * 5);
	expect(exec).toHaveBeenCalledTimes(1);
	expect(cursorCaptureSession.windowBounds).not.toBeNull();

	await resumeWindowBoundsCapture();
	expect(exec).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(WINDOW_BOUNDS_POLL_INTERVAL_MS);
	expect(exec).toHaveBeenCalledTimes(3);
});

it("does not restart polling on resume when capture was stopped", async () => {
	exec.mockResolvedValue({ stdout: windowListing });
	startWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(0);
	stopWindowBoundsCapture();

	await resumeWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(WINDOW_BOUNDS_POLL_INTERVAL_MS * 3);
	expect(exec).toHaveBeenCalledTimes(1);
});

it("uses complete streamed bounds, wins a polling race and falls back on staleness", async () => {
	const pending = deferredListing();
	startWindowBoundsCapture();
	await vi.advanceTimersByTimeAsync(0);
	const stream = new PassThrough();
	const detach = attachTrackedWindowBoundsStream(stream);
	stream.write("other\nWINDOW_BOUNDS:-20:40:1");
	expect(cursorCaptureSession.windowBounds).toBeNull();
	stream.write("00:50\r\n");
	const tracked = { x: -20, y: 40, width: 100, height: 50 };
	pending[0]({ stdout: windowListing });
	await vi.advanceTimersByTimeAsync(1000);
	expect(exec).toHaveBeenCalledTimes(1);
	expect(cursorCaptureSession.windowBounds).toEqual(tracked);
	await vi.advanceTimersByTimeAsync(2000);
	expect(exec).toHaveBeenCalledTimes(2);
	stream.write("WINDOW_BOUNDS:0:0:10:10\n");
	detach();
	pending[1]({ stdout: windowListing });
	await vi.advanceTimersByTimeAsync(1000);
	expect(exec).toHaveBeenCalledTimes(3);
	stopWindowBoundsCapture();
	stream.write("WINDOW_BOUNDS:1:1:10:10\n");
	expect(cursorCaptureSession.windowBounds).toBeNull();
});

it.each([
	"1:2:0:4",
	":2:3:4",
	"1:NaN:3:4",
	"1:2:3:-4",
	"1:2:3:4:5",
])("rejects malformed streamed bounds %s", (value) => {
	expect(parseWindowBoundsLine("WINDOW_BOUNDS:" + value)).toBeNull();
});

it("starts from already emitted recorder output and detaches on capture stop", async () => {
	const stream = new PassThrough();
	configureTrackedWindowStream(() => ({
		stream,
		initialOutput: "Recording started 123\nWINDOW_BOUNDS:-20:5:40:65\nWINDOW_BOU",
	}));
	try {
		startWindowBoundsCapture();
		expect(cursorCaptureSession.windowBounds).toEqual({ x: -20, y: 5, width: 40, height: 65 });
		stream.write("NDS:-10:1:100:100\n");
		await vi.advanceTimersByTimeAsync(1000);
		expect(exec).not.toHaveBeenCalled();
		expect(cursorCaptureSession.windowBounds?.x).toBe(-10);
		stopWindowBoundsCapture();
		expect(stream.listenerCount("data")).toBe(0);
	} finally {
		configureTrackedWindowStream(() => null);
	}
});
