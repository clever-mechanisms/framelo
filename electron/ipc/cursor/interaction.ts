import type { CursorInteractionType } from "../../ipcCore/types";
import { cursorCaptureSession } from "./captureSession";
import { type KeyTransition, recordKeystroke } from "./keystrokes";
import { getNormalizedCursorPoint, pushCursorSample } from "./telemetry";

const DOUBLE_CLICK_MAX_INTERVAL_MS = 350;
/** In normalized source coordinates. */
const DOUBLE_CLICK_MAX_DISTANCE = 0.04;

const NON_PRIMARY_BUTTON_CLICKS: Partial<Record<1 | 2 | 3, CursorInteractionType>> = {
	2: "right-click",
	3: "middle-click",
};

/** A left click is a double click when it lands close to the previous one, soon after it. */
function classifyLeftClick(point: { cx: number; cy: number }, timeMs: number) {
	const last = cursorCaptureSession.swapLastLeftClick({ timeMs, cx: point.cx, cy: point.cy });
	const isDoubleClick =
		last !== null &&
		timeMs - last.timeMs <= DOUBLE_CLICK_MAX_INTERVAL_MS &&
		Math.hypot(point.cx - last.cx, point.cy - last.cy) <= DOUBLE_CLICK_MAX_DISTANCE;
	return isDoubleClick ? "double-click" : "click";
}

export function recordCursorMouseDown(button: 1 | 2 | 3) {
	if (!cursorCaptureSession.active || cursorCaptureSession.paused) {
		return;
	}

	const point = getNormalizedCursorPoint();
	const timeMs = cursorCaptureSession.elapsedMs();
	const interactionType = NON_PRIMARY_BUTTON_CLICKS[button] ?? classifyLeftClick(point, timeMs);
	pushCursorSample(point.cx, point.cy, timeMs, interactionType);
}

export function recordCursorMouseUp() {
	if (!cursorCaptureSession.active || cursorCaptureSession.paused) {
		return;
	}

	const point = getNormalizedCursorPoint();
	if (!point) {
		return;
	}

	pushCursorSample(point.cx, point.cy, cursorCaptureSession.elapsedMs(), "mouseup");
}

/** Records a key press or release on the cursor telemetry clock (opt-in, see keystrokes.ts). */
export function recordKeyboardTransition(transition: KeyTransition | null) {
	if (!transition || !cursorCaptureSession.active) {
		return;
	}

	recordKeystroke(
		transition,
		cursorCaptureSession.paused ? null : cursorCaptureSession.elapsedMs(),
	);
}
