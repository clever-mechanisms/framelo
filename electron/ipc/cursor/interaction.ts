import { isFiniteNumber } from "../../../src/lib/valueNormalization";
import type { CursorInteractionType } from "../../ipcCore/types";
import { getScreen } from "../../ipcCore/utils";
import { cursorCaptureSession } from "./captureSession";
import { type KeyTransition, recordKeystroke } from "./keystrokes";
import {
	type CapturePoint,
	fields,
	normalizeSemanticTarget,
	parseActivityLine,
} from "./semanticTelemetry";
import {
	getCaptureReferenceBounds,
	normalizeScreenPointToCaptureBounds,
	pushCursorSample,
} from "./telemetry";

const DOUBLE_CLICK_MAX_INTERVAL_MS = 350;
const DOUBLE_CLICK_MAX_DISTANCE = 0.04;

type MouseStamp = { screenPoint?: Electron.Point; timestampMs?: number };
const clickFrames = new WeakMap<CapturePoint, Electron.Rectangle>();
const NON_PRIMARY_BUTTON_CLICKS: Partial<Record<1 | 2 | 3, CursorInteractionType>> = {
	2: "right-click",
	3: "middle-click",
};

function classifyLeftClick(point: { cx: number; cy: number }, timeMs: number) {
	const last = cursorCaptureSession.swapLastLeftClick({ timeMs, cx: point.cx, cy: point.cy });
	const isDoubleClick =
		last !== null &&
		timeMs >= last.timeMs &&
		timeMs - last.timeMs <= DOUBLE_CLICK_MAX_INTERVAL_MS &&
		Math.hypot(point.cx - last.cx, point.cy - last.cy) <= DOUBLE_CLICK_MAX_DISTANCE;
	return isDoubleClick ? "double-click" : "click";
}

function recordMouseEvent(button: 1 | 2 | 3 | null, stamp?: MouseStamp) {
	const timeMs = cursorCaptureSession.eventTime(stamp?.timestampMs);
	if (timeMs === null) return;
	const cursor = stamp?.screenPoint ?? getScreen().getCursorScreenPoint();
	const frame = getCaptureReferenceBounds(cursor);
	const point = normalizeScreenPointToCaptureBounds(cursor, frame);
	const type =
		button === null
			? "mouseup"
			: (NON_PRIMARY_BUTTON_CLICKS[button] ?? classifyLeftClick(point, timeMs));
	const sample = pushCursorSample(point.cx, point.cy, timeMs, type, undefined, point.inBounds);
	if (button !== null) clickFrames.set(sample, frame);
}

export function recordCursorMouseDown(button: 1 | 2 | 3, options?: MouseStamp) {
	recordMouseEvent(button, options);
}

export function recordCursorMouseUp(options?: MouseStamp) {
	recordMouseEvent(null, options);
}

function semanticSample(trigger: "mousedown" | "typing", timeMs: number) {
	let best: CapturePoint | undefined;
	for (const sample of cursorCaptureSession.samples) {
		const distance = Math.abs(sample.timeMs - timeMs);
		if (trigger === "typing") {
			if (distance <= 200 && (!best || sample.timeMs >= best.timeMs)) best = sample;
		} else if (sample.interactionType?.endsWith("click") && distance <= 150) {
			if (!best || distance < Math.abs(best.timeMs - timeMs)) best = sample;
		}
	}
	return best;
}

function recordSemanticTarget(
	trigger: "mousedown" | "typing",
	timeMs: number,
	raw: Record<string, unknown>,
) {
	const sample = semanticSample(trigger, timeMs);
	if (trigger === "mousedown" && !sample) return;
	const rect = fields(raw.caretBounds ?? raw.bounds);
	const cursor =
		isFiniteNumber(rect.x) && isFiniteNumber(rect.y)
			? { x: rect.x, y: rect.y }
			: getScreen().getCursorScreenPoint();
	const frame = (sample && clickFrames.get(sample)) ?? getCaptureReferenceBounds(cursor);
	const target = normalizeSemanticTarget(raw, frame);
	if (!target) return;
	if (sample) {
		sample.semanticTarget = target;
	} else {
		const point = normalizeScreenPointToCaptureBounds(cursor, frame);
		pushCursorSample(
			point.cx,
			point.cy,
			timeMs,
			"move",
			undefined,
			point.inBounds,
		).semanticTarget = target;
	}
}

export function recordActivityLine(line: string, toEpoch: (mono: number) => number) {
	const activity = parseActivityLine(line, (mono) =>
		cursorCaptureSession.eventTime(toEpoch(mono)),
	);
	switch (activity?.kind) {
		case "scroll":
			cursorCaptureSession.addScroll(activity.event);
			break;
		case "app":
			cursorCaptureSession.addAppSwitch(activity.event);
			break;
		case "semantic":
			recordSemanticTarget(activity.trigger, activity.timeMs, activity.raw);
			break;
	}
}

/** Records a key press or release on the cursor telemetry clock (opt-in, see keystrokes.ts). */
export function recordKeyboardTransition(transition: KeyTransition | null) {
	if (!transition || !cursorCaptureSession.active) return;
	recordKeystroke(
		transition,
		cursorCaptureSession.paused ? null : cursorCaptureSession.elapsedMs(),
	);
}
