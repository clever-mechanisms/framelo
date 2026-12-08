import type { Range } from "dnd-timeline";

/** Slider steps between "whole video" (0) and "closest view" (TIMELINE_ZOOM_MAX). */
export const TIMELINE_ZOOM_MAX = 100;
/** One click on the zoom in / zoom out buttons. */
export const TIMELINE_ZOOM_STEP = 10;

interface TimelineZoomBounds {
	totalMs: number;
	minVisibleRangeMs: number;
}

function getZoomBounds({ totalMs, minVisibleRangeMs }: TimelineZoomBounds) {
	const maxSpan = Math.max(1, totalMs);
	const minSpan = Math.max(1, Math.min(minVisibleRangeMs, maxSpan));
	return { maxSpan, minSpan };
}

/**
 * Maps the visible range onto the zoom slider. The scale is logarithmic so each
 * step zooms by the same factor, whether the video is ten seconds or an hour long.
 */
export function getTimelineZoomLevel(range: Range, bounds: TimelineZoomBounds): number {
	const { maxSpan, minSpan } = getZoomBounds(bounds);
	if (maxSpan <= minSpan) return 0;
	const span = Math.max(minSpan, Math.min(maxSpan, range.end - range.start));
	const level = (Math.log(maxSpan / span) / Math.log(maxSpan / minSpan)) * TIMELINE_ZOOM_MAX;
	return Math.max(0, Math.min(TIMELINE_ZOOM_MAX, Math.round(level * 100) / 100));
}

/**
 * Builds the visible range for a zoom level. The anchor (usually the playhead)
 * keeps its place on screen; when it is outside the current view, the view
 * zooms around its own center instead.
 */
export function getRangeForTimelineZoomLevel(
	level: number,
	range: Range,
	bounds: TimelineZoomBounds & { anchorMs?: number },
): Range {
	const { maxSpan, minSpan } = getZoomBounds(bounds);
	const clampedLevel = Math.max(0, Math.min(TIMELINE_ZOOM_MAX, level));
	const nextSpan =
		maxSpan <= minSpan
			? maxSpan
			: maxSpan * (minSpan / maxSpan) ** (clampedLevel / TIMELINE_ZOOM_MAX);
	const currentSpan = Math.max(1, range.end - range.start);
	const anchorInView =
		bounds.anchorMs !== undefined &&
		bounds.anchorMs >= range.start &&
		bounds.anchorMs <= range.end;
	const anchorMs = anchorInView ? (bounds.anchorMs as number) : range.start + currentSpan / 2;
	const anchorRatio = Math.max(0, Math.min(1, (anchorMs - range.start) / currentSpan));
	const maxStart = Math.max(0, maxSpan - nextSpan);
	const start = Math.max(0, Math.min(anchorMs - anchorRatio * nextSpan, maxStart));
	return { start, end: start + nextSpan };
}
