import type { ForwardedRef, RefObject } from "react";
import { useImperativeHandle } from "react";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type {
	TimelineEditorHandle,
	TimelineEditorProps,
	TimelineShortcutBindings,
} from "../core/timelineTypes";
import { useTimelineAnnotationActions } from "./actions/useTimelineAnnotationActions";
import { useTimelineAudioActions } from "./actions/useTimelineAudioActions";
import { useTimelineCaptionActions } from "./actions/useTimelineCaptionActions";
import { useTimelineClipActions } from "./actions/useTimelineClipActions";
import { useTimelineZoomActions } from "./actions/useTimelineZoomActions";
import { useTimelineDndBindings } from "./useTimelineDndBindings";
import { useTimelineKeyboardShortcuts } from "./useTimelineKeyboardShortcuts";
import { useTimelineNormalization } from "./useTimelineNormalization";
import { useTimelineSelection } from "./useTimelineSelection";

type UseTimelineEditorRuntimeParams = TimelineEditorProps & {
	ref: ForwardedRef<TimelineEditorHandle>;
	totalMs: number;
	/**
	 * Reads the committed playhead (ms) when an action runs (split, add zoom/annotation/audio,
	 * keyframe, annotation cycling). Must be stable so the editor does not re-render per tick.
	 */
	getCurrentTimeMs: () => number;
	safeMinDurationMs: number;
	captionCues: CaptionCue[];
	keyShortcuts: TimelineShortcutBindings;
	isTimelineFocusedRef: RefObject<boolean | null>;
};

export function useTimelineEditorRuntime(params: UseTimelineEditorRuntimeParams) {
	const { ref, videoDuration, totalMs, getCurrentTimeMs } = params;
	const blockSelection = useTimelineSelection(params);
	useTimelineNormalization(params);
	const dnd = useTimelineDndBindings(params);

	const timeline = { videoDuration, totalMs, getCurrentTimeMs };
	const zoomActions = useTimelineZoomActions({
		timeline,
		regions: { zoom: params.zoomRegions, clip: params.clipRegions },
		cursorTelemetry: params.cursorTelemetry,
		options: { disableAutoSuggestedZooms: params.disableAutoSuggestedZooms },
		autoSuggestZoomsTrigger: params.autoSuggestZoomsTrigger,
		onAutoSuggestZoomsConsumed: params.onAutoSuggestZoomsConsumed,
		onZoomAdded: params.onZoomAdded,
		onZoomSuggested: params.onZoomSuggested,
	});
	const captionActions = useTimelineCaptionActions({
		totalMs,
		captionRegions: params.captionCues,
		onCaptionAdded: params.onCaptionAdded,
	});
	const { handleSplitClip } = useTimelineClipActions({
		timeline,
		onClipSplit: params.onClipSplit,
	});
	const { handleAddAudio } = useTimelineAudioActions({
		timeline,
		regions: { audio: params.audioRegions },
		onAudioAdded: params.onAudioAdded,
	});
	const { handleAddAnnotation } = useTimelineAnnotationActions({
		timeline,
		defaultRegionDurationMs: zoomActions.defaultRegionDurationMs,
		onAnnotationAdded: params.onAnnotationAdded,
	});
	const { handleAddZoom, handleSuggestZooms, handleRegenerateAutoZooms } = zoomActions;

	useTimelineKeyboardShortcuts({
		...blockSelection,
		keyShortcuts: params.keyShortcuts,
		isTimelineFocusedRef: params.isTimelineFocusedRef,
		annotationCount: params.annotationRegions.length,
		selection: params.selection,
		handleAddZoom,
		handleSplitClip,
		handleAddAnnotation: () => handleAddAnnotation(),
	});

	const { keyframes } = blockSelection;
	useImperativeHandle(
		ref,
		() => ({
			addZoom: handleAddZoom,
			suggestZooms: handleSuggestZooms,
			regenerateAutoZooms: handleRegenerateAutoZooms,
			splitClip: handleSplitClip,
			addAnnotation: handleAddAnnotation,
			addAudio: handleAddAudio,
			keyframes,
		}),
		[
			handleAddAnnotation,
			handleAddAudio,
			handleAddZoom,
			handleRegenerateAutoZooms,
			handleSuggestZooms,
			handleSplitClip,
			keyframes,
		],
	);

	return {
		...blockSelection,
		...dnd,
		...zoomActions,
		...captionActions,
		handleSplitClip,
		handleAddAudio,
		handleAddAnnotation,
	};
}
