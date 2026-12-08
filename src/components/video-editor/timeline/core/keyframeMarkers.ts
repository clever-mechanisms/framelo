import type { Span } from "dnd-timeline";
import { type ClipPresentation, getPlayheadDisplayTime } from "./clipPresentation";

export interface KeyframeMarker {
	/** Milliseconds from the item start, as stored (mask keyframes). */
	offsetMs: number;
	/** Pixels from the start of the block's visible part. */
	offsetPx: number;
}

/**
 * Where an item's keyframes sit on its block. Each keyframe is mapped to display time like the
 * playhead (one on the item's end uses the end side of a cut, so it stays on this block), then
 * measured from the start of the block's visible part. Keyframes past the item's end (left by a
 * shorter trim) and keyframes scrolled out of view are dropped.
 */
export function getKeyframeMarkers(
	offsetsMs: readonly number[],
	span: Span,
	clips: ClipPresentation[],
	visible: Span,
	valueToPixels: (value: number) => number,
): KeyframeMarker[] {
	const markers: KeyframeMarker[] = [];
	for (const offsetMs of offsetsMs) {
		const timeMs = span.start + offsetMs;
		if (offsetMs < 0 || timeMs > span.end) continue;
		const displayMs = getPlayheadDisplayTime(
			timeMs,
			clips,
			timeMs === span.end && offsetMs > 0 ? "end" : "start",
		);
		if (displayMs < visible.start || displayMs > visible.end) continue;
		markers.push({ offsetMs, offsetPx: valueToPixels(displayMs - visible.start) });
	}
	return markers;
}
