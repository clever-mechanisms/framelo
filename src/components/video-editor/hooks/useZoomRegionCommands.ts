import type { Span } from "dnd-timeline";
import { type Dispatch, type SetStateAction, useCallback, useMemo } from "react";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import {
	attachSmartZoomMetadata,
	isAutoZoomRegion,
	type SmartZoomRegionMetadata,
	scaleToNearestZoomDepth,
} from "@/lib/scene/camera/smartZoomTypes";
import type { EditorIds } from "@/lib/scene/editorIds";
import {
	clampFocusToDepth,
	DEFAULT_ZOOM_DEPTH,
	ZOOM_DEPTH_SCALES,
	type ZoomDepth,
	type ZoomFocus,
	type ZoomMode,
	type ZoomRegion,
} from "@/lib/scene/model/zoom";
import type { EditorEffectSection } from "../../../lib/editorSections";
import type { SuggestedZoomRegion } from "../autoZoom/smartAutoZoomEngine";
import { useEditorRefs } from "../state/editorStore";
import type { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";
import { type SelectTimelineItem, selectedIdOf } from "../timeline/core/timelineSelection";

type SuggestionMetadata = SmartZoomRegionMetadata & { mode?: ZoomMode };

interface UseZoomRegionCommandsParams {
	select: SelectTimelineItem;
	videoPath: string | null;
	update: UpdateEditTimeline;
	selectedZoomId: string | null;
	setActiveEffectSection: Dispatch<SetStateAction<EditorEffectSection>>;
	ids: EditorIds;
	freshZoom: FreshRecordingAutoZoom;
}
function makeRegion(id: string, span: Span, focus: ZoomFocus, metadata: SuggestionMetadata) {
	const { source = "auto", scale, visualOutcome, targetRect } = metadata;
	const depth = scale === undefined ? DEFAULT_ZOOM_DEPTH : scaleToNearestZoomDepth(scale);
	return attachSmartZoomMetadata(
		{
			id,
			startMs: Math.round(span.start),
			endMs: Math.round(span.end),
			focus: clampFocusToDepth(focus, depth),
			depth,
			mode: metadata.mode ?? (targetRect ? "manual" : "auto"),
		},
		{ source, scale, visualOutcome, targetRect },
	);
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
	const { readLatest } = useEditorRefs();
	const handleSelectZoom = useCallback(
		(id: string | null) => {
			select("zoom", id);
			if (id) setActiveEffectSection("zoom");
		},
		[select, setActiveEffectSection],
	);
	const add = useCallback(
		(span: Span, focus: ZoomFocus, metadata: SuggestionMetadata) => {
			const region = makeRegion(ids.next("zoom"), span, focus, metadata);
			freshZoom.markSuggested(videoPath);
			update("zoomRegions", (current) => [...current, region]);
			return region.id;
		},
		[ids, freshZoom, videoPath, update],
	);
	const handleZoomAdded = useCallback(
		(span: Span) => {
			select("zoom", add(span, { cx: 0.5, cy: 0.5 }, { source: "manual" }));
		},
		[select, add],
	);
	const handleZoomSuggested = useCallback(
		(span: Span, focus: ZoomFocus, metadata: SuggestionMetadata = {}) => {
			add(span, focus, metadata);
		},
		[add],
	);
	const edit = useCallback(
		(
			id: string | null,
			change: (region: ZoomRegion) => Partial<ZoomRegion & SmartZoomRegionMetadata>,
		) => {
			if (id === null) return;
			update("zoomRegions", (current) =>
				current.map((region) =>
					region.id === id ? { ...region, ...change(region), source: "manual" } : region,
				),
			);
		},
		[update],
	);
	const handleZoomSpanChange = useCallback(
		(id: string, span: Span) =>
			edit(id, () => ({ startMs: Math.round(span.start), endMs: Math.round(span.end) })),
		[edit],
	);
	const handleZoomFocusChange = useCallback(
		(id: string, focus: ZoomFocus) =>
			edit(id, (r) => ({ focus: clampFocusToDepth(focus, r.depth) })),
		[edit],
	);
	const handleZoomScaleForId = useCallback(
		(id: string, value: number, focus?: ZoomFocus) => {
			if (!Number.isFinite(value)) return;
			const scale = Math.min(5, Math.max(1.1, value));
			const depth = scaleToNearestZoomDepth(scale);
			edit(id, (r) => ({
				scale,
				depth,
				focus: clampFocusToDepth(focus ?? r.focus, depth),
			}));
		},
		[edit],
	);
	const handleZoomScaleChange = useCallback(
		(value: number) => {
			if (selectedZoomId !== null) handleZoomScaleForId(selectedZoomId, value);
		},
		[handleZoomScaleForId, selectedZoomId],
	);
	const handleZoomDepthChange = useCallback(
		(depth: ZoomDepth) => handleZoomScaleChange(ZOOM_DEPTH_SCALES[depth]),
		[handleZoomScaleChange],
	);
	const handleZoomModeChange = useCallback(
		(mode: ZoomMode) => edit(selectedZoomId, () => ({ mode })),
		[edit, selectedZoomId],
	);
	const handleZoomDelete = useCallback(
		(id: string) => {
			update("zoomRegions", (current) => current.filter((r) => r.id !== id));
			if (selectedZoomId === id) select("zoom", null);
		},
		[update, select, selectedZoomId],
	);
	const handleReplaceAutoZooms = useCallback(
		(suggestions: SuggestedZoomRegion[]) => {
			const next = suggestions.map((s) =>
				makeRegion(ids.next("zoom"), s, s.focus, { ...s, source: "auto" }),
			);
			const latest = readLatest();
			const currentSelectedZoomId = selectedIdOf(latest.timeline.selection, "zoom");
			const selected = latest.timeline.edit.zoomRegions.find(
				(r) => r.id === currentSelectedZoomId,
			);
			freshZoom.markSuggested(videoPath);
			update("zoomRegions", (current) => {
				const pinned = current.filter((r) => !isAutoZoomRegion(r));
				return [
					...pinned,
					...next.filter(
						(r) => !pinned.some((p) => r.endMs > p.startMs && r.startMs < p.endMs),
					),
				];
			});
			if (selected && isAutoZoomRegion(selected)) select("zoom", null);
		},
		[ids, update, readLatest, freshZoom, videoPath, select],
	);
	return useMemo(
		() => ({
			handleSelectZoom,
			handleZoomAdded,
			handleZoomSuggested,
			handleZoomSpanChange,
			handleZoomFocusChange,
			handleZoomDepthChange,
			handleZoomScaleChange,
			handleZoomScaleForId,
			handleZoomModeChange,
			handleZoomDelete,
			handleReplaceAutoZooms,
		}),
		[
			handleSelectZoom,
			handleZoomAdded,
			handleZoomSuggested,
			handleZoomSpanChange,
			handleZoomFocusChange,
			handleZoomDepthChange,
			handleZoomScaleChange,
			handleZoomScaleForId,
			handleZoomModeChange,
			handleZoomDelete,
			handleReplaceAutoZooms,
		],
	);
}
