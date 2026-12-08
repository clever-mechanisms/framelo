import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURSOR_TELEMETRY_VERSION } from "../../ipcCore/constants";

const { writeFile, rm } = vi.hoisted(() => ({
	writeFile: vi.fn(),
	rm: vi.fn(),
}));

vi.mock("node:fs/promises", () => ({
	default: {
		writeFile,
		rm,
	},
}));

vi.mock("electron", () => ({
	app: {
		getPath: vi.fn(() => "/tmp"),
	},
}));

vi.mock("../../ipcCore/utils", () => ({
	getTelemetryPathForVideo: vi.fn(() => "/tmp/recording.cursor.json"),
	getScreen: vi.fn(() => ({
		getCursorScreenPoint: () => ({ x: 0, y: 0 }),
		getPrimaryDisplay: () => ({ scaleFactor: 1 }),
		getDisplayNearestPoint: () => ({ bounds: { x: 0, y: 0, width: 1, height: 1 } }),
		getAllDisplays: () => [],
	})),
}));

import { cursorCaptureSession } from "./captureSession";
import {
	getActiveKeystrokes,
	recordKeystroke,
	startKeystrokeCapture,
	stopKeystrokeCapture,
} from "./keystrokes";
import {
	normalizeCursorTelemetrySamples,
	pauseCursorCaptureAtBoundary,
	persistPendingCursorTelemetry,
	pushCursorSample,
	snapshotCursorTelemetryForPersistence,
	writeCursorTelemetry,
} from "./telemetry";

describe("cursor telemetry pause clock", () => {
	beforeEach(() => {
		writeFile.mockReset();
		rm.mockReset();
		cursorCaptureSession.begin(1_000);
	});

	it("subtracts paused time from elapsed cursor timestamps", () => {
		expect(cursorCaptureSession.elapsedMs(1_120)).toBe(120);

		cursorCaptureSession.pause(1_200);
		expect(cursorCaptureSession.elapsedMs(1_450)).toBe(200);

		cursorCaptureSession.resume(1_700);
		expect(cursorCaptureSession.elapsedMs(1_900)).toBe(400);
	});

	it("ignores duplicate pause or resume transitions", () => {
		cursorCaptureSession.pause(1_150);
		cursorCaptureSession.pause(1_250);
		cursorCaptureSession.resume(1_500);
		cursorCaptureSession.resume(1_650);

		expect(cursorCaptureSession.elapsedMs(1_900)).toBe(550);
	});

	it("drops cursor samples captured after the renderer pause boundary", () => {
		pushCursorSample(0.1, 0.1, 120, "move");
		pushCursorSample(0.2, 0.2, 205, "move");
		pushCursorSample(0.3, 0.3, 260, "move");

		pauseCursorCaptureAtBoundary(1_200);

		expect(cursorCaptureSession.elapsedMs(1_500)).toBe(200);
		expect(cursorCaptureSession.samples.map((sample) => sample.timeMs)).toEqual([120]);

		cursorCaptureSession.resume(1_700);
		expect(cursorCaptureSession.elapsedMs(1_900)).toBe(400);
	});

	it("normalizes cursor telemetry samples before persisting them", async () => {
		const samples = normalizeCursorTelemetrySamples([
			{ timeMs: 30, cx: 2, cy: -1, interactionType: "click", cursorType: "pointer" },
			{ timeMs: -10, cx: Number.NaN, cy: 0.2, interactionType: "drag", cursorType: "ibeam" },
			{ timeMs: 10, cx: 0.25, cy: 0.75, interactionType: "move", cursorType: "text" },
		]);

		expect(samples).toEqual([
			{ timeMs: 0, cx: 0.5, cy: 0.2, interactionType: undefined, cursorType: undefined },
			{ timeMs: 10, cx: 0.25, cy: 0.75, interactionType: "move", cursorType: "text" },
			{ timeMs: 30, cx: 1, cy: 0, interactionType: "click", cursorType: "pointer" },
		]);

		await writeCursorTelemetry("/tmp/recording.mp4", samples);

		expect(writeFile).toHaveBeenCalledWith(
			"/tmp/recording.cursor.json",
			JSON.stringify(
				{
					version: CURSOR_TELEMETRY_VERSION,
					samples,
				},
				null,
				2,
			),
			"utf-8",
		);
		expect(rm).not.toHaveBeenCalled();
	});

	it("removes the sidecar when saving an empty cursor telemetry payload", async () => {
		await writeCursorTelemetry("/tmp/recording.mp4", []);

		expect(rm).toHaveBeenCalledWith("/tmp/recording.cursor.json", { force: true });
		expect(writeFile).not.toHaveBeenCalled();
	});
});

describe("keystrokes alongside cursor telemetry", () => {
	beforeEach(() => {
		writeFile.mockReset();
		rm.mockReset();
		cursorCaptureSession.begin(1_000);
		startKeystrokeCapture(true);
	});

	afterEach(() => {
		stopKeystrokeCapture();
	});

	it("drops keystrokes after the pause boundary with the cursor samples", () => {
		recordKeystroke({ type: "down", code: "KeyA", modifiers: [] }, 150);
		recordKeystroke({ type: "down", code: "KeyB", modifiers: [] }, 250);

		pauseCursorCaptureAtBoundary(1_200);

		expect(getActiveKeystrokes().map((event) => event.code)).toEqual(["KeyA"]);
		cursorCaptureSession.resume(1_300);
	});

	it("saves keystrokes next to the cursor telemetry, even if they fail to save", async () => {
		pushCursorSample(0.1, 0.1, 100, "move");
		recordKeystroke({ type: "down", code: "KeyA", modifiers: [] }, 150);
		snapshotCursorTelemetryForPersistence();
		writeFile.mockRejectedValueOnce(new Error("disk full"));

		await persistPendingCursorTelemetry("/tmp/recording.mp4");

		expect(writeFile.mock.calls.map(([file]) => file)).toEqual([
			"/tmp/recording.mp4.keystrokes.json",
			"/tmp/recording.cursor.json",
		]);
	});
});
