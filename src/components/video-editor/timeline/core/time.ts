import type { Range } from "dnd-timeline";
import { FALLBACK_RANGE_MS, TARGET_MARKER_COUNT } from "./constants";

export interface TimelineScaleConfig {
	minItemDurationMs: number;
	defaultItemDurationMs: number;
	minVisibleRangeMs: number;
}

/** The coarsest scale, used when even it would show too many markers. */
const LARGEST_SCALE = { intervalSeconds: 3600, gridSeconds: 300 };

const SCALE_CANDIDATES = [
	{ intervalSeconds: 0.05, gridSeconds: 0.01 },
	{ intervalSeconds: 0.1, gridSeconds: 0.02 },
	{ intervalSeconds: 0.25, gridSeconds: 0.05 },
	{ intervalSeconds: 0.5, gridSeconds: 0.1 },
	{ intervalSeconds: 1, gridSeconds: 0.25 },
	{ intervalSeconds: 2, gridSeconds: 0.5 },
	{ intervalSeconds: 5, gridSeconds: 1 },
	{ intervalSeconds: 10, gridSeconds: 2 },
	{ intervalSeconds: 15, gridSeconds: 3 },
	{ intervalSeconds: 30, gridSeconds: 5 },
	{ intervalSeconds: 60, gridSeconds: 10 },
	{ intervalSeconds: 120, gridSeconds: 20 },
	{ intervalSeconds: 300, gridSeconds: 30 },
	{ intervalSeconds: 600, gridSeconds: 60 },
	{ intervalSeconds: 900, gridSeconds: 120 },
	{ intervalSeconds: 1800, gridSeconds: 180 },
	LARGEST_SCALE,
];

export function calculateAxisScale(
	visibleRangeMs: number,
	widthPx?: number,
): {
	intervalMs: number;
	gridMs: number;
} {
	const visibleSeconds = visibleRangeMs / 1000;
	const markerCount = widthPx ? Math.max(2, Math.floor(widthPx / 80)) : TARGET_MARKER_COUNT;
	const candidate =
		SCALE_CANDIDATES.find((scaleCandidate) => {
			if (visibleSeconds <= 0) {
				return true;
			}
			return visibleSeconds / scaleCandidate.intervalSeconds <= markerCount;
		}) ?? LARGEST_SCALE;

	return {
		intervalMs: Math.round(candidate.intervalSeconds * 1000),
		gridMs: Math.round(candidate.gridSeconds * 1000),
	};
}

export function calculateTimelineScale(durationSeconds: number): TimelineScaleConfig {
	const totalMs = Math.max(0, Math.round(durationSeconds * 1000));
	const minItemDurationMs = 100;

	const defaultItemDurationMs =
		totalMs > 0
			? Math.max(minItemDurationMs, Math.min(Math.round(totalMs * 0.05), 30000))
			: Math.max(minItemDurationMs, 1000);

	const minVisibleRangeMs = 300;

	return {
		minItemDurationMs,
		defaultItemDurationMs,
		minVisibleRangeMs,
	};
}

export function createInitialRange(totalMs: number): Range {
	if (totalMs > 0) {
		return { start: 0, end: totalMs };
	}

	return { start: 0, end: FALLBACK_RANGE_MS };
}

export function normalizeWheelDeltaToPixels(delta: number, deltaMode: number) {
	if (deltaMode === 1) {
		return delta * 16;
	}

	if (deltaMode === 2) {
		return delta * 240;
	}

	return delta;
}

/** Decimal places a tick label needs at this tick spacing. */
function labelDigits(intervalMs: number) {
	if (intervalMs < 250) return 2;
	if (intervalMs < 1000) return 1;
	return 0;
}

export function formatTimeLabel(milliseconds: number, intervalMs: number) {
	const digits = labelDigits(intervalMs);
	const factor = 10 ** digits;
	const safeMs = Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0;
	const total =
		(digits ? Math.round((safeMs / 1000) * factor) : Math.floor(safeMs / 1000)) / factor;
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor(total / 60) % 60;
	const seconds = (total % 60).toFixed(digits).padStart(digits ? 3 + digits : 2, "0");
	return hours
		? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
		: `${minutes}:${seconds}`;
}

/** The timeline's one time format (RULES.md "Type"): m:ss.s, the same as the inspector. */
export function formatPlayheadTime(ms: number): string {
	return formatTimeLabel(Math.round(Math.max(0, ms) / 100) * 100, 500);
}

/** A block's span in the timeline format, as the inspector header shows it. */
export function formatTimeRange(startMs: number, endMs: number): string {
	return `${formatPlayheadTime(startMs)}–${formatPlayheadTime(endMs)}`;
}
