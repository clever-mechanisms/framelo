// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/cursor_interpolation.rs
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { interpolateCursorPosition } from "@/lib/scene/model/cursorPosition";
import type { SpringConfig } from "../camera/motionSmoothing";

/** The spring target snaps to the next press once it is at most this far away. */
export const CURSOR_CLICK_LOOKAHEAD_MS = 500;
/** The spring switches to the stiffer click profile this long before a press. */
const CURSOR_CLICK_SPRING_WINDOW_MS = 175;
/**
 * Telemetry spans longer than this hold the earlier sample instead of gliding
 * across the gap (Cap uses 4 simulation steps; Framelo samples every ~33 ms).
 */
export const CURSOR_TELEMETRY_GAP_HOLD_MS = 133;
/**
 * Sparser telemetry (looped cursor paths are time-stretched) only holds spans
 * longer than this many of its own typical sample intervals.
 */
const CURSOR_TELEMETRY_GAP_HOLD_INTERVALS = 4;

// Per-60 Hz-step one-pole coefficient (~130 ms time constant) so the lead eases
// in when the spring profile changes instead of popping the target.
const CURSOR_LEAD_SMOOTHING = 0.12;
const CURSOR_LEAD_SMOOTHING_STEP_MS = 1000 / 60;

const CURSOR_CLICK_SPRING = { stiffness: 530, damping: 40, mass: 1 } as const;
const CURSOR_DRAG_SPRING = { stiffness: 1000, damping: 40, mass: 1 } as const;

export type CursorSpringProfile = "default" | "click" | "drag";

const CURSOR_PROFILE_SPRINGS: Record<
	CursorSpringProfile,
	typeof CURSOR_CLICK_SPRING | typeof CURSOR_DRAG_SPRING | null
> = {
	default: null,
	click: CURSOR_CLICK_SPRING,
	drag: CURSOR_DRAG_SPRING,
};

interface CursorPress {
	timeMs: number;
	cx: number;
	cy: number;
}

interface CursorTelemetryIndex {
	sampleCount: number;
	presses: CursorPress[];
	primaryEdges: Array<{ timeMs: number; down: boolean }>;
	gapHoldMs: number;
}

const telemetryIndexCache = new WeakMap<CursorTelemetryPoint[], CursorTelemetryIndex>();

/** Mouse-down samples: the presses the spring and the press shrink anticipate. */
export function isCursorPressSample(sample: { interactionType?: string }) {
	return (
		sample.interactionType === "click" ||
		sample.interactionType === "double-click" ||
		sample.interactionType === "right-click" ||
		sample.interactionType === "middle-click"
	);
}

function getMedianSampleIntervalMs(samples: CursorTelemetryPoint[]) {
	const intervals: number[] = [];
	for (let index = 1; index < samples.length; index += 1) {
		const interval = samples[index].timeMs - samples[index - 1].timeMs;
		if (interval > 0) {
			intervals.push(interval);
		}
	}
	if (intervals.length === 0) {
		return 0;
	}
	intervals.sort((a, b) => a - b);
	return intervals[intervals.length >> 1];
}

function getTelemetryIndex(samples: CursorTelemetryPoint[]): CursorTelemetryIndex {
	const cached = telemetryIndexCache.get(samples);
	if (cached && cached.sampleCount === samples.length) {
		return cached;
	}

	const presses: CursorPress[] = [];
	const primaryEdges: CursorTelemetryIndex["primaryEdges"] = [];
	for (const sample of samples) {
		if (isCursorPressSample(sample)) {
			presses.push({ timeMs: sample.timeMs, cx: sample.cx, cy: sample.cy });
		}
		if (sample.interactionType === "click" || sample.interactionType === "double-click") {
			primaryEdges.push({ timeMs: sample.timeMs, down: true });
		} else if (sample.interactionType === "mouseup") {
			primaryEdges.push({ timeMs: sample.timeMs, down: false });
		}
	}

	const index = {
		sampleCount: samples.length,
		presses,
		primaryEdges,
		gapHoldMs: Math.max(
			CURSOR_TELEMETRY_GAP_HOLD_MS,
			getMedianSampleIntervalMs(samples) * CURSOR_TELEMETRY_GAP_HOLD_INTERVALS,
		),
	};
	telemetryIndexCache.set(samples, index);
	return index;
}

/**
 * Telemetry spans longer than this hold the earlier sample instead of gliding across
 * the gap. Anything that pins the cursor to telemetry (e.g. the end freeze) uses it too,
 * so it lands where the spring is aiming.
 */
export function getCursorTelemetryGapHoldMs(samples: CursorTelemetryPoint[]) {
	return getTelemetryIndex(samples).gapHoldMs;
}

/** Index of the first entry strictly after `timeMs` (entries sorted by time). */
function firstIndexAfter(entries: Array<{ timeMs: number }>, timeMs: number) {
	let lo = 0;
	let hi = entries.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (entries[mid].timeMs <= timeMs) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

function findNextPressWithin(timeline: CursorTelemetryIndex, timeMs: number, windowMs: number) {
	const next = timeline.presses[firstIndexAfter(timeline.presses, timeMs)];
	return next && next.timeMs - timeMs <= windowMs ? next : null;
}

/**
 * Cap anticipates mouse-up events as well; Framelo only anticipates presses so
 * a dragged item never drifts away from the cursor just before it is released.
 */
export function getCursorSpringProfile(
	samples: CursorTelemetryPoint[],
	timeMs: number,
): CursorSpringProfile {
	const timeline = getTelemetryIndex(samples);
	if (findNextPressWithin(timeline, timeMs, CURSOR_CLICK_SPRING_WINDOW_MS)) {
		return "click";
	}

	const latestEdge = timeline.primaryEdges[firstIndexAfter(timeline.primaryEdges, timeMs) - 1];
	return latestEdge?.down ? "drag" : "default";
}

/** A spring chasing a constant-velocity target trails it by damping / stiffness seconds. */
export function getCursorSpringLagMs(config: Pick<SpringConfig, "stiffness" | "damping">) {
	if (Number.isNaN(config.stiffness) || config.stiffness <= 0) {
		return 0;
	}
	return (config.damping / config.stiffness) * 1000;
}

/**
 * Click and drag profiles only ever make the cursor snappier: when the user's
 * own spring is already stiffer, it is kept.
 */
export function getCursorProfileSpringConfig(
	baseConfig: SpringConfig,
	profile: CursorSpringProfile,
): SpringConfig {
	const profileSpring = CURSOR_PROFILE_SPRINGS[profile];
	if (!profileSpring || getCursorSpringLagMs(profileSpring) >= getCursorSpringLagMs(baseConfig)) {
		return baseConfig;
	}
	return { ...baseConfig, ...profileSpring };
}

export interface CursorMotionTarget {
	cx: number;
	cy: number;
	springConfig: SpringConfig;
	leadMs: number;
}

/**
 * Picks where the cursor spring should aim for the frame ending at `timeMs`.
 * The target leads the raw path by the active spring's own lag, so the smoothed
 * cursor lands on the real cursor position instead of trailing the video. The
 * spring holds each target for the whole frame, which already leads by half a
 * frame, so that part is subtracted to keep every frame rate on the raw path.
 * Within the click look-ahead window the target becomes the press position.
 */
export function resolveCursorMotionTarget(
	samples: CursorTelemetryPoint[],
	timeMs: number,
	deltaMs: number,
	baseConfig: SpringConfig,
	previousLeadMs: number | null,
): CursorMotionTarget | null {
	if (samples.length === 0) {
		return null;
	}

	const springConfig = getCursorProfileSpringConfig(
		baseConfig,
		getCursorSpringProfile(samples, timeMs),
	);
	const targetLeadMs = getCursorSpringLagMs(springConfig);
	const leadMs =
		previousLeadMs === null
			? targetLeadMs
			: previousLeadMs +
				(targetLeadMs - previousLeadMs) *
					(1 - (1 - CURSOR_LEAD_SMOOTHING) ** (deltaMs / CURSOR_LEAD_SMOOTHING_STEP_MS));

	const telemetryIndex = getTelemetryIndex(samples);
	const press = findNextPressWithin(telemetryIndex, timeMs, CURSOR_CLICK_LOOKAHEAD_MS);
	if (press) {
		return { cx: press.cx, cy: press.cy, springConfig, leadMs };
	}

	const position = interpolateCursorPosition(
		samples,
		timeMs + Math.max(0, leadMs - deltaMs / 2),
		telemetryIndex.gapHoldMs,
	);
	return position ? { ...position, springConfig, leadMs } : null;
}
