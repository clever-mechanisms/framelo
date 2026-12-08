import type { Span } from "dnd-timeline";
import { useCallback, useMemo, useState } from "react";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { ZoomRegion } from "@/lib/scene/model/zoom";

/** The parts of a clip a live trim takes away: before its new start and after its new end. */
function getRemovedSegments(clip: ClipRegion, span: Span) {
	const newStart = Math.round(span.start);
	const newEnd = Math.round(span.end);
	const segments: { startMs: number; endMs: number }[] = [];
	if (newStart > clip.startMs) segments.push({ startMs: clip.startMs, endMs: newStart });
	if (newEnd < clip.endMs) segments.push({ startMs: newEnd, endMs: clip.endMs });
	return segments;
}

/** How far a live clip span moves the whole clip, or 0 when it trims or resizes it. */
function getClipMoveDelta(clip: ClipRegion, span: Span) {
	const startDelta = Math.round(span.start) - clip.startMs;
	const endDelta = Math.round(span.end) - clip.endMs;
	const isMove = Math.abs(startDelta - endDelta) < 1 && Math.abs(startDelta) > 0;
	return isMove ? startDelta : 0;
}

/**
 * Zooms follow a clip while it is dragged: a moved clip carries the zooms over it, and zooms
 * over a part a trim takes away are hidden until the edit lands.
 */
function getLiveZoomPreview(
	clipRegions: ClipRegion[],
	liveSpanPreviewById: Record<string, Span>,
	zoomRegions: ZoomRegion[],
) {
	const previewSpans: Record<string, Span> = { ...liveSpanPreviewById };
	const hiddenZoomIds = new Set<string>();

	for (const [previewId, previewSpan] of Object.entries(liveSpanPreviewById)) {
		const oldClip = clipRegions.find((clip) => clip.id === previewId);
		if (!oldClip) continue;
		const delta = getClipMoveDelta(oldClip, previewSpan);
		const removedSegments = getRemovedSegments(oldClip, previewSpan);
		for (const zoom of zoomRegions) {
			if (delta !== 0 && zoom.startMs < oldClip.endMs && zoom.endMs > oldClip.startMs) {
				previewSpans[zoom.id] = { start: zoom.startMs + delta, end: zoom.endMs + delta };
			}
			if (
				removedSegments.some(
					(segment) => zoom.startMs < segment.endMs && zoom.endMs > segment.startMs,
				)
			) {
				hiddenZoomIds.add(zoom.id);
			}
		}
	}

	return { previewSpans, hiddenZoomIds };
}

/**
 * Live spans of the blocks being dragged, and whether a drag is in progress. The canvas draws
 * waveforms and zooms from these previews until the edit lands.
 */
export function useTimelineDragPreview(clipRegions: ClipRegion[], zoomRegions: ZoomRegion[]) {
	const [liveSpanPreviewById, setLiveSpanPreviewById] = useState<Record<string, Span>>({});
	const [isDragging, setIsDragging] = useState(false);
	const liveZoomPreview = useMemo(
		() => getLiveZoomPreview(clipRegions, liveSpanPreviewById, zoomRegions),
		[clipRegions, liveSpanPreviewById, zoomRegions],
	);
	const handleLiveSpanPreviewChange = useCallback((id: string, span: Span | null) => {
		setLiveSpanPreviewById((prev) => {
			if (!span) {
				if (!(id in prev)) return prev;
				const next = { ...prev };
				delete next[id];
				return next;
			}
			const current = prev[id];
			if (current && current.start === span.start && current.end === span.end) {
				return prev;
			}
			return { ...prev, [id]: span };
		});
	}, []);
	const liveHiddenItemIds = useMemo(
		() => Array.from(liveZoomPreview.hiddenZoomIds),
		[liveZoomPreview.hiddenZoomIds],
	);

	return {
		isDragging,
		setIsDragging,
		handleLiveSpanPreviewChange,
		previewSpans: liveZoomPreview.previewSpans,
		liveHiddenItemIds,
	};
}
