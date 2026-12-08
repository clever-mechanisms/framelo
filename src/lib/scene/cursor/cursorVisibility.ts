import {
	type ClipRegion,
	getClipSourceEndMs,
	mapTimelineTimeToSourceTime,
	sortClipRegions,
} from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { interpolateCursorPosition } from "@/lib/scene/model/cursorPosition";
import { clamp } from "@/lib/valueNormalization";
import {
	CURSOR_CLICK_LOOKAHEAD_MS,
	getCursorTelemetryGapHoldMs,
	isCursorPressSample,
} from "./cursorMotion";

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/layers/cursor.rs
// (press shrink timing and idle fade timings).
export const CURSOR_PRESS_DURATION_MS = 130;
export const CURSOR_PRESS_SCALE = 0.8;
export const CURSOR_IDLE_MIN_DELAY_MS = 500;
export const CURSOR_IDLE_MAX_DELAY_MS = 5000;
export const CURSOR_IDLE_FADE_OUT_MS = 400;
const CURSOR_IDLE_RESUME_LOOKAHEAD_MS = 250;
export const CURSOR_FREEZE_AT_END_MAX_SECONDS = 5;
// Where a frozen range meets moving footage, the path switches over within this long.
const CURSOR_FREEZE_EDGE_MS = 1;

export const DEFAULT_CURSOR_PRESS_SHRINK = false;
export const DEFAULT_CURSOR_HIDE_WHEN_IDLE = false;
export const DEFAULT_CURSOR_HIDE_WHEN_IDLE_DELAY_MS = 2000;
const DEFAULT_CURSOR_FREEZE_AT_END_SECONDS = 0;

// About a pixel on a wide display: smaller steps are sampling noise, not movement.
const CURSOR_IDLE_MOVEMENT_EPSILON = 0.0003;

type CursorPressEvent = { timeMs: number; down: boolean };
/** The telemetry fields these helpers read; native export samples carry them too. */
type CursorVisibilitySample = Pick<CursorTelemetryPoint, "timeMs" | "cx" | "cy"> & {
	interactionType?: string;
};

const pressEventsCache = new WeakMap<readonly CursorVisibilitySample[], CursorPressEvent[]>();
const activityTimesCache = new WeakMap<readonly CursorVisibilitySample[], number[]>();

function smoothstep(edge0: number, edge1: number, value: number) {
	if (edge1 <= edge0) {
		return value < edge0 ? 0 : 1;
	}
	const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

/** Number of entries whose time is at or before `timeMs` (entries sorted ascending). */
function countAtOrBefore<T>(items: readonly T[], timeMs: number, getTime: (item: T) => number) {
	let lo = 0;
	let hi = items.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (getTime(items[mid]) <= timeMs) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

export function normalizeCursorHideWhenIdleDelayMs(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value)
		? clamp(value, CURSOR_IDLE_MIN_DELAY_MS, CURSOR_IDLE_MAX_DELAY_MS)
		: DEFAULT_CURSOR_HIDE_WHEN_IDLE_DELAY_MS;
}

export function normalizeCursorFreezeAtEndSeconds(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value)
		? clamp(value, 0, CURSOR_FREEZE_AT_END_MAX_SECONDS)
		: DEFAULT_CURSOR_FREEZE_AT_END_SECONDS;
}

/**
 * Mouse-down / mouse-up pairs from the telemetry. Telemetry records a click at
 * mouse-down; a press with no recorded mouse-up is treated as an instant release
 * so the cursor never stays shrunk.
 */
function getCursorPressEvents(samples: readonly CursorVisibilitySample[]): CursorPressEvent[] {
	const cached = pressEventsCache.get(samples);
	if (cached) return cached;

	const events: CursorPressEvent[] = [];
	let pendingDownMs: number | null = null;
	for (const sample of samples) {
		if (isCursorPressSample(sample)) {
			if (pendingDownMs !== null) {
				events.push({ timeMs: pendingDownMs, down: false });
			}
			events.push({ timeMs: sample.timeMs, down: true });
			pendingDownMs = sample.timeMs;
		} else if (sample.interactionType === "mouseup" && pendingDownMs !== null) {
			events.push({ timeMs: Math.max(pendingDownMs, sample.timeMs), down: false });
			pendingDownMs = null;
		}
	}
	if (pendingDownMs !== null) {
		events.push({ timeMs: pendingDownMs, down: false });
	}

	pressEventsCache.set(samples, events);
	return events;
}

/**
 * How far the cursor is from its pressed size: 1 at rest, 0 fully pressed. The cursor
 * eases down over the 130 ms before mouse-down, stays pressed while the button is held
 * and eases back over the 130 ms after release.
 */
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/layers/cursor.rs (get_click_t)
export function getCursorPressProgress(
	samples: readonly CursorVisibilitySample[],
	timeMs: number,
): number {
	const events = getCursorPressEvents(samples);
	if (events.length === 0) return 1;

	const split = countAtOrBefore(events, timeMs, (event) => event.timeMs);
	const next = events[split];
	const prev = split > 0 ? events[split - 1] : undefined;

	if (next && !next.down) return 0;
	if (prev?.down) return 0;

	let progress = 1;
	if (next?.down && next.timeMs - timeMs <= CURSOR_PRESS_DURATION_MS) {
		progress = smoothstep(0, CURSOR_PRESS_DURATION_MS, next.timeMs - timeMs);
	}
	// Unlike Cap, take the lower of release and next press so a quick double click
	// never jumps back up between the two presses.
	if (prev && !prev.down && timeMs - prev.timeMs <= CURSOR_PRESS_DURATION_MS) {
		progress = Math.min(
			progress,
			smoothstep(0, CURSOR_PRESS_DURATION_MS, timeMs - prev.timeMs),
		);
	}
	return progress;
}

/** Cursor size multiplier for the press shrink: 1 at rest, 0.8 while pressed. */
export function getCursorPressScale(
	samples: readonly CursorVisibilitySample[],
	timeMs: number,
): number {
	const progress = getCursorPressProgress(samples, timeMs);
	return CURSOR_PRESS_SCALE + (1 - CURSOR_PRESS_SCALE) * progress;
}

/**
 * Times the cursor showed activity: the first sample, every move and every button change.
 * The cursor spring heads for each press up to `CURSOR_CLICK_LOOKAHEAD_MS` early (see
 * cursorMotion.ts), so a press away from where the cursor rests counts from then on: an
 * idle-hidden cursor fades in before it starts that move, not after it has arrived.
 */
function getCursorActivityTimes(samples: readonly CursorVisibilitySample[]): number[] {
	const cached = activityTimesCache.get(samples);
	if (cached) return cached;

	const times: number[] = [];
	let needsSort = false;
	for (let index = 0; index < samples.length; index += 1) {
		const sample = samples[index];
		const previous = index > 0 ? samples[index - 1] : null;
		const isPress = isCursorPressSample(sample);
		if (isPress && previous) {
			const lookaheadStartMs = Math.max(
				samples[0].timeMs,
				sample.timeMs - CURSOR_CLICK_LOOKAHEAD_MS,
			);
			const from = interpolateCursorPosition(samples, lookaheadStartMs);
			if (
				from &&
				Math.hypot(sample.cx - from.cx, sample.cy - from.cy) > CURSOR_IDLE_MOVEMENT_EPSILON
			) {
				times.push(lookaheadStartMs);
				needsSort = true;
			}
		}
		const isActivity =
			!previous ||
			isPress ||
			sample.interactionType === "mouseup" ||
			Math.hypot(sample.cx - previous.cx, sample.cy - previous.cy) >
				CURSOR_IDLE_MOVEMENT_EPSILON;
		if (isActivity) {
			times.push(sample.timeMs);
		}
	}
	if (needsSort) {
		times.sort((left, right) => left - right);
	}
	const unique = times.filter((time, index) => index === 0 || time !== times[index - 1]);

	activityTimesCache.set(samples, unique);
	return unique;
}

/**
 * Cursor opacity for "hide when idle": after `delayMs` (at least 500 ms) without
 * movement or clicks the cursor fades out over 400 ms, and fades back in over the
 * 250 ms before it moves again.
 */
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/layers/cursor.rs (compute_cursor_idle_opacity)
export function getCursorIdleOpacity(
	samples: readonly CursorVisibilitySample[],
	timeMs: number,
	delayMs: number,
): number {
	const times = getCursorActivityTimes(samples);
	const split = countAtOrBefore(times, timeMs, (time) => time);
	if (split === 0) return 1;

	const hideDelayMs = Math.max(CURSOR_IDLE_MIN_DELAY_MS, delayMs);
	const idleMs = timeMs - times[split - 1];
	const fadeOut =
		idleMs <= hideDelayMs
			? 1
			: 1 - smoothstep(0, CURSOR_IDLE_FADE_OUT_MS, idleMs - hideDelayMs);
	const nextActivityMs = times[split];
	const fadeIn =
		nextActivityMs === undefined
			? 0
			: smoothstep(
					0,
					CURSOR_IDLE_RESUME_LOOKAHEAD_MS,
					CURSOR_IDLE_RESUME_LOOKAHEAD_MS - (nextActivityMs - timeMs),
				);
	return clamp(Math.max(fadeOut, fadeIn), 0, 1);
}

export type CursorFreezeSourceRange = { startMs: number; endMs: number };

/**
 * The source ranges the last `seconds` of the edited video read from, in timeline
 * order; the cursor holds still across them. With clips the end is walked back through
 * the clips in timeline order, so reordered clips only freeze the footage the tail shows;
 * without clips it counts back from `sourceEndMs`.
 */
export function getCursorFreezeSourceRanges(options: {
	seconds: number;
	clipRegions: readonly ClipRegion[];
	sourceEndMs: number;
}): CursorFreezeSourceRange[] {
	const freezeMs = normalizeCursorFreezeAtEndSeconds(options.seconds) * 1000;
	if (freezeMs <= 0) return [];

	const clips = sortClipRegions(options.clipRegions.filter((clip) => clip.endMs > clip.startMs));
	if (clips.length === 0) {
		return [
			{
				startMs: Math.max(0, options.sourceEndMs - freezeMs),
				endMs: Number.POSITIVE_INFINITY,
			},
		];
	}

	const ranges: CursorFreezeSourceRange[] = [];
	let remainingMs = freezeMs;
	for (let index = clips.length - 1; index >= 0 && remainingMs > 0; index -= 1) {
		const clip = clips[index];
		const freezeStartMs = Math.max(clip.startMs, clip.endMs - remainingMs);
		ranges.unshift({
			startMs: mapTimelineTimeToSourceTime(freezeStartMs, [clip]),
			endMs: getClipSourceEndMs(clip),
		});
		remainingMs -= clip.endMs - freezeStartMs;
	}
	return ranges;
}

function mergeCursorFreezeRanges(ranges: readonly CursorFreezeSourceRange[]) {
	const merged: CursorFreezeSourceRange[] = [];
	for (const range of [...ranges].sort((left, right) => left.startMs - right.startMs)) {
		const last = merged.at(-1);
		if (last && range.startMs <= last.endMs) {
			last.endMs = Math.max(last.endMs, range.endMs);
		} else if (range.endMs > range.startMs) {
			merged.push({ ...range });
		}
	}
	return merged;
}

/**
 * Telemetry whose position holds still across `ranges` (from `getCursorFreezeSourceRanges`),
 * at the position the first range starts with. Clicks and cursor shapes inside the ranges
 * are kept, at the frozen position; telemetry outside them is unchanged. Frozen samples
 * carry `freezeStartMs`, which the cursor spring uses to stop at the freeze start (see
 * `getCursorFreezeStartMs`).
 */
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/lib.rs (stop_movement_in_last_seconds)
export function freezeCursorTelemetryInRanges(
	samples: CursorTelemetryPoint[],
	ranges: readonly CursorFreezeSourceRange[],
): CursorTelemetryPoint[] {
	const lastSample = samples.at(-1);
	if (ranges.length === 0 || lastSample === undefined) {
		return samples;
	}
	// Past the last sample the cursor already holds still.
	const lastSampleMs = lastSample.timeMs;
	const merged = mergeCursorFreezeRanges(ranges).filter((range) => range.startMs < lastSampleMs);
	if (merged.length === 0) {
		return samples;
	}

	// Same gap hold as the cursor spring, so the cursor holds where it already is.
	const gapHoldMs = getCursorTelemetryGapHoldMs(samples);
	const freezeStartMs = ranges[0].startMs;
	const anchor = interpolateCursorPosition(samples, freezeStartMs, gapHoldMs) ?? samples[0];
	const frozen: CursorTelemetryPoint[] = [];
	const pushAfterLast = (point: CursorTelemetryPoint) => {
		const previous = frozen.at(-1);
		if (!previous || previous.timeMs < point.timeMs) {
			frozen.push(point);
		}
	};
	const pushAnchor = (timeMs: number) =>
		pushAfterLast({ timeMs, cx: anchor.cx, cy: anchor.cy, freezeStartMs });
	// Where a range meets moving footage (an internal cut), switch between the real path
	// and the anchor within a millisecond instead of blending over a whole sample interval.
	const pushRealPosition = (timeMs: number, beforeMs: number) => {
		const position = interpolateCursorPosition(samples, timeMs, gapHoldMs);
		if (
			timeMs < beforeMs &&
			position &&
			(position.cx !== anchor.cx || position.cy !== anchor.cy)
		) {
			pushAfterLast({ timeMs, cx: position.cx, cy: position.cy });
		}
	};
	const pushRangeStart = (range: CursorFreezeSourceRange) => {
		// The tail's first range already starts where the anchor is.
		if (range.startMs !== freezeStartMs) {
			pushRealPosition(range.startMs - CURSOR_FREEZE_EDGE_MS, range.startMs);
		}
		pushAnchor(range.startMs);
	};
	let rangeIndex = 0;
	let rangeStarted = false;
	const startRangeOnce = (range: CursorFreezeSourceRange) => {
		if (!rangeStarted) {
			pushRangeStart(range);
			rangeStarted = true;
		}
	};
	for (const sample of samples) {
		while (rangeIndex < merged.length && merged[rangeIndex].endMs <= sample.timeMs) {
			// Pin both ends so source time inside the range never blends toward moving samples;
			// footage from the range end on (a clip that starts there) moves again.
			const ended = merged[rangeIndex];
			startRangeOnce(ended);
			pushAnchor(ended.endMs - CURSOR_FREEZE_EDGE_MS);
			pushRealPosition(
				ended.endMs,
				Math.min(
					sample.timeMs,
					merged[rangeIndex + 1]?.startMs ?? Number.POSITIVE_INFINITY,
				),
			);
			rangeIndex += 1;
			rangeStarted = false;
		}
		const range = merged[rangeIndex];
		if (range && sample.timeMs >= range.startMs) {
			startRangeOnce(range);
			frozen.push({ ...sample, cx: anchor.cx, cy: anchor.cy, freezeStartMs });
		} else {
			frozen.push(sample);
		}
	}
	return frozen;
}

/**
 * The source time the cursor freeze starts at when `timeMs` is inside a frozen stretch
 * of `freezeCursorTelemetryInRanges` telemetry, otherwise null.
 */
export function getCursorFreezeStartMs(
	samples: readonly CursorTelemetryPoint[],
	timeMs: number,
): number | null {
	const index = countAtOrBefore(samples, timeMs, (sample) => sample.timeMs) - 1;
	const freezeStartMs = index >= 0 ? samples[index].freezeStartMs : undefined;
	if (freezeStartMs === undefined) {
		return null;
	}
	const next = samples[index + 1];
	return !next || next.freezeStartMs !== undefined ? freezeStartMs : null;
}
