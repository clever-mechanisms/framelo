import type { Span } from "dnd-timeline";
import { type Dispatch, type SetStateAction, useCallback, useMemo } from "react";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import type { EditorIds } from "@/lib/scene/editorIds";
import {
	clampFocusToDepth,
	DEFAULT_ZOOM_DEPTH,
	type ZoomDepth,
	type ZoomFocus,
	type ZoomMode,
	type ZoomRegion,
} from "@/lib/scene/model/zoom";
import type { EditorEffectSection } from "../../../lib/editorSections";
import type { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";
import type { SelectTimelineItem } from "../timeline/core/timelineSelection";

interface UseZoomRegionCommandsParams {
	select: SelectTimelineItem;
	videoPath: string | null;
	update: UpdateEditTimeline;
	selectedZoomId: string | null;
	setActiveEffectSection: Dispatch<SetStateAction<EditorEffectSection>>;
	ids: EditorIds;
	freshZoom: FreshRecordingAutoZoom;
}

export function useZoomRegionCommands({
	select,
	videoPath,
	update,
	selectedZoomId,
	setActiveEffectSection,
	ids,
	freshZoom,
}: UseZoomRegionCommandsParams) {
	const handleSelectZoom = useCallback(
		(id: string | null) => {
			select("zoom", id);
			// Deselecting keeps the Zoom tab open so the breadcrumb leads back to it.
			if (id) setActiveEffectSection("zoom");
		},
		[select, setActiveEffectSection],
	);

	const markFreshRecordingSuggestion = useCallback(() => {
		freshZoom.markSuggested(videoPath);
	}, [freshZoom, videoPath]);

	const handleZoomAdded = useCallback(
		(span: Span) => {
			const id = ids.next("zoom");
			const depth = DEFAULT_ZOOM_DEPTH;
			const newRegion: ZoomRegion = {
				id,
				startMs: Math.round(span.start),
				endMs: Math.round(span.end),
				depth,
				focus: clampFocusToDepth({ cx: 0.5, cy: 0.5 }, depth),
				// Mode describes camera tracking behavior, not how the region was created.
				mode: "auto",
			};
			markFreshRecordingSuggestion();
			update("zoomRegions", (current) => [...current, newRegion]);
			select("zoom", id);
		},
		[markFreshRecordingSuggestion, ids, select, update],
	);

	const handleZoomSuggested = useCallback(
		(span: Span, focus: ZoomFocus) => {
			const newRegion: ZoomRegion = {
				id: ids.next("zoom"),
				startMs: Math.round(span.start),
				endMs: Math.round(span.end),
				depth: DEFAULT_ZOOM_DEPTH,
				focus: clampFocusToDepth(focus, DEFAULT_ZOOM_DEPTH),
				mode: "auto",
			};
			markFreshRecordingSuggestion();
			update("zoomRegions", (current) => [...current, newRegion]);
		},
		[markFreshRecordingSuggestion, ids, update],
	);

	const handleZoomSpanChange = useCallback(
		(id: string, span: Span) => {
			update("zoomRegions", (current) =>
				current.map((region) =>
					region.id === id
						? {
								...region,
								startMs: Math.round(span.start),
								endMs: Math.round(span.end),
							}
						: region,
				),
			);
		},
		[update],
	);
	const handleZoomFocusChange = useCallback(
		(id: string, focus: ZoomFocus) => {
			update("zoomRegions", (current) =>
				current.map((region) =>
					region.id === id
						? { ...region, focus: clampFocusToDepth(focus, region.depth) }
						: region,
				),
			);
		},
		[update],
	);
	const handleZoomDepthChange = useCallback(
		(depth: ZoomDepth) => {
			if (!selectedZoomId) return;
			update("zoomRegions", (current) =>
				current.map((region) =>
					region.id === selectedZoomId
						? { ...region, depth, focus: clampFocusToDepth(region.focus, depth) }
						: region,
				),
			);
		},
		[selectedZoomId, update],
	);
	const handleZoomModeChange = useCallback(
		(mode: ZoomMode) => {
			if (!selectedZoomId) return;
			update("zoomRegions", (current) =>
				current.map((region) =>
					region.id === selectedZoomId ? { ...region, mode } : region,
				),
			);
		},
		[selectedZoomId, update],
	);
	const handleZoomDelete = useCallback(
		(id: string) => {
			update("zoomRegions", (current) => current.filter((region) => region.id !== id));
			if (selectedZoomId === id) select("zoom", null);
		},
		[select, selectedZoomId, update],
	);

	return useMemo(
		() => ({
			handleSelectZoom,
			handleZoomAdded,
			handleZoomSuggested,
			handleZoomSpanChange,
			handleZoomFocusChange,
			handleZoomDepthChange,
			handleZoomModeChange,
			handleZoomDelete,
		}),
		[
			handleSelectZoom,
			handleZoomAdded,
			handleZoomSuggested,
			handleZoomSpanChange,
			handleZoomFocusChange,
			handleZoomDepthChange,
			handleZoomModeChange,
			handleZoomDelete,
		],
	);
}
