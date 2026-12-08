import type { Span } from "dnd-timeline";
import { useCallback, useMemo } from "react";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import {
	getAnnotationTrackIndex,
	getAudioTrackIndex,
	isAnnotationTrackRowId,
	isAudioTrackRowId,
} from "../core/rows";
import { spansOverlap } from "../core/spans";
import type { ClipSequenceSpan, TimelineRenderItem } from "../core/timelineTypes";
import { buildAllRegionSpans, buildTimelineItems, resolveDropRowId } from "../model/timelineModel";

interface UseTimelineDndBindingsParams {
	zoomRegions: ZoomRegion[];
	clipRegions: ClipRegion[];
	annotationRegions: AnnotationRegion[];
	audioRegions: AudioRegion[];
	captionCues: CaptionCue[];
	onZoomSpanChange: (id: string, span: Span) => void;
	onClipSpanChange: (id: string, span: ClipSequenceSpan) => void;
	onAnnotationSpanChange: (id: string, span: Span, trackIndex?: number) => void;
	onAudioSpanChange: (id: string, span: Span, trackIndex?: number) => void;
	onCaptionSpanChange: (id: string, span: Span) => void;
}

type TimelineItemKind = "zoom" | "clip" | "annotation" | "audio" | "caption" | null;

export function useTimelineDndBindings({
	zoomRegions,
	clipRegions,
	annotationRegions,
	audioRegions,
	captionCues,
	onZoomSpanChange,
	onClipSpanChange,
	onAnnotationSpanChange,
	onAudioSpanChange,
	onCaptionSpanChange,
}: UseTimelineDndBindingsParams) {
	const resolveItemKind = useCallback(
		(id: string): TimelineItemKind => {
			if (zoomRegions.some((r) => r.id === id)) return "zoom";
			if (clipRegions.some((r) => r.id === id)) return "clip";
			if (annotationRegions.some((r) => r.id === id)) return "annotation";
			if (audioRegions.some((r) => r.id === id)) return "audio";
			if (captionCues.some((c) => c.id === id)) return "caption";
			return null;
		},
		[zoomRegions, clipRegions, annotationRegions, audioRegions, captionCues],
	);

	const resolveTrackIndex = useCallback(
		(kind: "annotation" | "audio", id: string, rowId?: string): number => {
			if (kind === "annotation") {
				return rowId && isAnnotationTrackRowId(rowId)
					? getAnnotationTrackIndex(rowId)
					: (annotationRegions.find((region) => region.id === id)?.trackIndex ?? 0);
			}
			return rowId && isAudioTrackRowId(rowId)
				? getAudioTrackIndex(rowId)
				: (audioRegions.find((region) => region.id === id)?.trackIndex ?? 0);
		},
		[annotationRegions, audioRegions],
	);

	const hasOverlap = useCallback(
		(newSpan: Span, excludeId?: string, rowId?: string): boolean => {
			if (!excludeId) return false;
			const itemKind = resolveItemKind(excludeId);

			if (itemKind === "annotation") return false;

			const checkOverlap = (regions: { id: string; startMs: number; endMs: number }[]) =>
				regions.some((region) => {
					if (region.id === excludeId) return false;
					return spansOverlap(newSpan, { start: region.startMs, end: region.endMs });
				});

			if (itemKind === "zoom") return checkOverlap(zoomRegions);
			if (itemKind === "clip") return checkOverlap(clipRegions);
			// Captions share a single lane and must never overlap, so validate a dragged or
			// resized caption against the other cues just like the other timeline items.
			if (itemKind === "caption") return checkOverlap(captionCues);

			if (itemKind === "audio") {
				const activeTrackIndex = resolveTrackIndex("audio", excludeId, rowId);
				return checkOverlap(
					audioRegions.filter((region) => (region.trackIndex ?? 0) === activeTrackIndex),
				);
			}

			return false;
		},
		[resolveItemKind, resolveTrackIndex, zoomRegions, clipRegions, audioRegions, captionCues],
	);

	const timelineItems = useMemo<TimelineRenderItem[]>(
		() =>
			buildTimelineItems({
				zoomRegions,
				clipRegions,
				annotationRegions,
				audioRegions,
				captionCues,
			}),
		[zoomRegions, clipRegions, annotationRegions, audioRegions, captionCues],
	);

	const allRegionSpans = useMemo(
		() =>
			buildAllRegionSpans({
				zoomRegions,
				clipRegions,
				audioRegions,
				annotationRegions,
				captionCues,
			}),
		[zoomRegions, clipRegions, audioRegions, annotationRegions, captionCues],
	);

	const getResolvedDropRowId = useCallback(
		(id: string, proposedRowId: string) => resolveDropRowId(id, proposedRowId, timelineItems),
		[timelineItems],
	);

	const handleItemSpanChange = useCallback(
		(id: string, span: ClipSequenceSpan, rowId?: string) => {
			const itemKind = resolveItemKind(id);
			if (itemKind === "zoom") {
				onZoomSpanChange(id, span);
			} else if (itemKind === "clip") {
				onClipSpanChange(id, span);
			} else if (itemKind === "annotation") {
				const nextTrackIndex = resolveTrackIndex("annotation", id, rowId);
				onAnnotationSpanChange(id, span, nextTrackIndex);
			} else if (itemKind === "audio") {
				const nextTrackIndex = resolveTrackIndex("audio", id, rowId);
				onAudioSpanChange(id, span, nextTrackIndex);
			} else if (itemKind === "caption") {
				onCaptionSpanChange(id, span);
			}
		},
		[
			resolveItemKind,
			resolveTrackIndex,
			onZoomSpanChange,
			onClipSpanChange,
			onAnnotationSpanChange,
			onAudioSpanChange,
			onCaptionSpanChange,
		],
	);

	return {
		hasOverlap,
		timelineItems,
		allRegionSpans,
		getResolvedDropRowId,
		handleItemSpanChange,
	};
}
