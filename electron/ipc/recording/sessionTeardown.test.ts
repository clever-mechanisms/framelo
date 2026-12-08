import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	stopWindowBoundsCapture: vi.fn(),
	stopNativeCursorMonitor: vi.fn(),
	endCursorCapture: vi.fn(),
	resetCursorCaptureClock: vi.fn(),
	snapshotCursorTelemetryForPersistence: vi.fn(),
	clearCursorSamples: vi.fn(),
}));

vi.mock("../cursor/bounds", () => ({ stopWindowBoundsCapture: mocks.stopWindowBoundsCapture }));
vi.mock("../cursor/monitor", () => ({ stopNativeCursorMonitor: mocks.stopNativeCursorMonitor }));
vi.mock("../cursor/telemetry", () => ({
	snapshotCursorTelemetryForPersistence: mocks.snapshotCursorTelemetryForPersistence,
}));
vi.mock("../cursor/captureSession", () => ({
	cursorCaptureSession: {
		end: mocks.endCursorCapture,
		resetClock: mocks.resetCursorCaptureClock,
		clearSamples: mocks.clearCursorSamples,
	},
}));

import { stopCursorRecordingResources, watchRecordingRenderer } from "./sessionTeardown";

function createWebContents() {
	return new EventEmitter() as unknown as WebContents & EventEmitter;
}

beforeEach(() => {
	for (const mock of Object.values(mocks)) mock.mockReset();
});

it("stops every cursor recording resource and keeps samples for persistence", () => {
	stopCursorRecordingResources();

	expect(mocks.endCursorCapture).toHaveBeenCalledOnce();
	expect(mocks.stopWindowBoundsCapture).toHaveBeenCalledOnce();
	expect(mocks.stopNativeCursorMonitor).toHaveBeenCalledOnce();
	expect(mocks.snapshotCursorTelemetryForPersistence).toHaveBeenCalledOnce();
	expect(mocks.snapshotCursorTelemetryForPersistence.mock.invocationCallOrder[0]).toBeLessThan(
		mocks.clearCursorSamples.mock.invocationCallOrder[0],
	);
});

it("reports a crashed recording renderer once", () => {
	const webContents = createWebContents();
	const onLost = vi.fn();
	watchRecordingRenderer(webContents, onLost);

	webContents.emit("render-process-gone", {}, { reason: "crashed" });
	webContents.emit("destroyed");

	expect(onLost).toHaveBeenCalledExactlyOnceWith("render-process-gone: crashed");
	expect(webContents.listenerCount("render-process-gone")).toBe(0);
	expect(webContents.listenerCount("destroyed")).toBe(0);
});

it("reports a destroyed recording renderer", () => {
	const webContents = createWebContents();
	const onLost = vi.fn();
	watchRecordingRenderer(webContents, onLost);

	webContents.emit("destroyed");

	expect(onLost).toHaveBeenCalledExactlyOnceWith("destroyed");
});

it("stops watching once released", () => {
	const webContents = createWebContents();
	const onLost = vi.fn();
	const release = watchRecordingRenderer(webContents, onLost);

	release();
	webContents.emit("render-process-gone", {}, { reason: "crashed" });
	webContents.emit("destroyed");

	expect(onLost).not.toHaveBeenCalled();
	expect(webContents.listenerCount("render-process-gone")).toBe(0);
});
