import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: {
		getPath: vi.fn(() => "/tmp"),
		setPath: vi.fn(),
		isReady: vi.fn(() => true),
	},
}));

const screen = vi.hoisted(() => ({
	cursor: { x: 0, y: 0 },
	displays: [] as Array<{
		id: number;
		bounds: { x: number; y: number; width: number; height: number };
	}>,
}));
vi.mock("../../ipcCore/utils", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../ipcCore/utils")>()),
	getScreen: () => ({
		getCursorScreenPoint: () => screen.cursor,
		getAllDisplays: () => screen.displays,
		getDisplayNearestPoint: () => screen.displays[0],
	}),
}));

import { setSelectedSource } from "../../ipcCore/state";
import type { SelectedSource } from "../../ipcCore/types";
import { cursorCaptureSession } from "./captureSession";
import {
	recordActivityLine,
	recordCursorMouseDown,
	recordCursorMouseUp,
	recordKeyboardTransition,
} from "./interaction";
import { getActiveKeystrokes, startKeystrokeCapture, stopKeystrokeCapture } from "./keystrokes";

describe("recordKeyboardTransition", () => {
	afterEach(() => {
		stopKeystrokeCapture();
		cursorCaptureSession.end();
		cursorCaptureSession.resetClock();
		vi.useRealTimers();
	});

	it("timestamps keys on the cursor clock and skips them while paused or not recording", () => {
		vi.useFakeTimers();
		vi.setSystemTime(10_000);
		cursorCaptureSession.begin(9_000);
		startKeystrokeCapture(true);

		recordKeyboardTransition({ type: "down", code: "KeyA", modifiers: [] });
		cursorCaptureSession.pause(10_100);
		vi.setSystemTime(10_200);
		recordKeyboardTransition({ type: "down", code: "KeyB", modifiers: [] });
		cursorCaptureSession.resume(10_500);
		vi.setSystemTime(10_600);
		recordKeyboardTransition({ type: "up", code: "KeyA", modifiers: [] });
		recordKeyboardTransition(null);
		cursorCaptureSession.end();
		recordKeyboardTransition({ type: "down", code: "KeyC", modifiers: [] });

		expect(
			getActiveKeystrokes().map((event) => [event.timeMs, event.type, event.code]),
		).toEqual([
			[1_000, "down", "KeyA"],
			[1_200, "up", "KeyA"],
		]);
	});
});

describe("recordCursorMouseDown", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(10_000);
		setSelectedSource({ id: "screen:1:0", name: "Screen", display_id: "2" } as SelectedSource);
		cursorCaptureSession.setWindowBounds(null);
		screen.displays = [
			{ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 1000 } },
			{ id: 2, bounds: { x: 1000, y: 0, width: 2000, height: 1000 } },
		];
		screen.cursor = { x: 2000, y: 500 };
		cursorCaptureSession.begin(10_000);
	});

	afterEach(() => {
		cursorCaptureSession.end();
		setSelectedSource(null);
		cursorCaptureSession.resetClock();
		vi.useRealTimers();
	});

	function clickAt(timeMs: number, button: 1 | 2 | 3 = 1) {
		vi.setSystemTime(10_000 + timeMs);
		recordCursorMouseDown(button);
	}

	function recordedClicks() {
		return cursorCaptureSession.samples.map((sample) => [
			sample.timeMs,
			sample.interactionType,
			sample.cx,
			sample.cy,
		]);
	}

	it("records a second nearby left click within 350 ms as a double click", () => {
		clickAt(0);
		screen.cursor = { x: 2040, y: 500 };
		clickAt(350);
		clickAt(1000);
		screen.cursor = { x: 2200, y: 500 };
		clickAt(1100);

		expect(recordedClicks()).toEqual([
			[0, "click", 0.5, 0.5],
			[350, "double-click", 0.52, 0.5],
			[1000, "click", 0.52, 0.5],
			[1100, "click", 0.6, 0.5],
		]);
	});

	it("records right and middle clicks without affecting double-click detection", () => {
		clickAt(0);
		clickAt(100, 2);
		clickAt(200, 3);
		clickAt(300);

		expect(recordedClicks().map(([, type]) => type)).toEqual([
			"click",
			"right-click",
			"middle-click",
			"double-click",
		]);
	});

	it("normalizes clicks to the recorded window, clamped to its frame", () => {
		setSelectedSource({ id: "window:7:0", name: "Docs" } as SelectedSource);
		cursorCaptureSession.setWindowBounds({ x: 1500, y: 0, width: 1000, height: 500 });
		clickAt(0);
		screen.cursor = { x: 100, y: 900 };
		clickAt(1000);

		expect(recordedClicks()).toEqual([
			[0, "click", 0.5, 1],
			[1000, "click", 0, 1],
		]);
	});

	it("records stamped coordinates and time, including releases outside the capture", () => {
		recordCursorMouseDown(2, { screenPoint: { x: 1500, y: 200 }, timestampMs: 10_010 });
		recordCursorMouseUp({ screenPoint: { x: 999, y: 1001 }, timestampMs: 10_025 });
		expect(recordedClicks()).toEqual([
			[10, "right-click", 0.25, 0.2],
			[25, "mouseup", 0, 1],
		]);
		expect(cursorCaptureSession.samples.map((sample) => sample.inBounds)).toEqual([
			true,
			false,
		]);
	});

	it("matches asynchronous AX against the closest click and its original window frame", () => {
		setSelectedSource({ id: "window:7:0", name: "Docs" } as SelectedSource);
		cursorCaptureSession.setWindowBounds({ x: 1500, y: 0, width: 1000, height: 500 });
		clickAt(20);
		clickAt(100);
		cursorCaptureSession.setWindowBounds({ x: 100, y: 100, width: 500, height: 500 });
		const raw = {
			trigger: "mousedown",
			role: "AXButton",
			monotonicMs: 22,
			bounds: { x: 1500, y: 0, width: 100, height: 50 },
		};
		recordActivityLine("SEMANTIC:" + JSON.stringify(raw), (t) => 10_000 + t);
		expect(cursorCaptureSession.samples[0].semanticTarget?.bounds).toEqual({
			x: 0,
			y: 0,
			width: 0.1,
			height: 0.1,
		});
		recordActivityLine(
			"SEMANTIC:" + JSON.stringify({ ...raw, monotonicMs: 251 }),
			(t) => 10_000 + t,
		);
		expect(cursorCaptureSession.samples[1]).not.toHaveProperty("semanticTarget");
	});

	it("attaches typing to the latest nearby sample or inserts a timestamped caret sample", () => {
		clickAt(20);
		clickAt(100);
		const typing = (time: number) =>
			recordActivityLine(
				"SEMANTIC:" +
					JSON.stringify({
						trigger: "typing",
						monotonicMs: time,
						role: "AXTextField",
						caretBounds: { x: 1500, y: 100, width: 0, height: 20 },
					}),
				(t) => 10_000 + t,
			);
		typing(30);
		typing(305);
		expect(cursorCaptureSession.samples[0].semanticTarget).toBeUndefined();
		expect(cursorCaptureSession.samples[1].semanticTarget?.role).toBe("AXTextField");
		expect(cursorCaptureSession.samples[2]).toMatchObject({
			timeMs: 305,
			interactionType: "move",
			cx: 0.25,
			cy: 0.1,
			semanticTarget: { caretBounds: { x: 0.25, width: 0, height: expect.closeTo(0.02) } },
		});
	});

	it("skips clicks while capture is paused or inactive", () => {
		cursorCaptureSession.pause(10_000);
		clickAt(100);
		cursorCaptureSession.resume(10_200);
		cursorCaptureSession.end();
		clickAt(300);

		expect(recordedClicks()).toEqual([]);
	});
});
