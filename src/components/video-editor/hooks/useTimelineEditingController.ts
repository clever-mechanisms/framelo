import { useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import { useVideoEditorAudio } from "../audio/useVideoEditorAudio";
import {
	useEditorAppearance,
	useEditorPreview,
	useEditorProject,
	useEditorRefs,
	useEditorSession,
	useEditorTimeline,
} from "../state/editorStore";
import { selectedIdOf } from "../timeline/core/timelineSelection";
import { getErrorMessage, summarizeErrorMessage } from "../videoEditorUtils";
import { useAnnotationRegionCommands } from "./useAnnotationRegionCommands";
import { useAudioRegionCommands } from "./useAudioRegionCommands";
import { useCaptionCommands } from "./useCaptionCommands";
import { useClipRegionCommands } from "./useClipRegionCommands";
import { useCursorTelemetry } from "./useCursorTelemetry";
import { useEditorGlobalInteractions } from "./useEditorGlobalInteractions";
import { useEditorPlaybackControls } from "./useEditorPlaybackControls";
import { useFreshRecordingAutoZoom } from "./useFreshRecordingAutoZoom";
import { useKeystrokeOverlay } from "./useKeystrokeOverlay";
import { useKeystrokeTelemetry } from "./useKeystrokeTelemetry";
import { useRenderTimeline } from "./useRenderTimeline";
import { useSilenceRemoval } from "./useSilenceRemoval";
import { useTimelineProjection } from "./useTimelineProjection";
import { useTranscriptEditCommands } from "./useTranscriptEditCommands";
import { useZoomRegionCommands } from "./useZoomRegionCommands";

/**
 * The timeline editing commands and the derived timeline over the editor store. The project
 * controller supplies the open source and the undo history.
 */
export function useTimelineEditingController(
	currentSourcePath: string | null,
	history: { handleUndo: () => void; handleRedo: () => void },
) {
	const { t } = useI18n();
	const { shortcuts } = useShortcuts();
	const { videoPath, videoSourcePath, loading } = useEditorProject();
	const { ids, freshZoom, videoPlaybackRef, timelineRef } = useEditorRefs();
	const { setActiveEffectSection, setAutoSuggestZoomsTrigger } = useEditorSession();
	const { duration, isPreviewReady } = useEditorPreview();
	const timeline = useEditorTimeline();
	const { cursor: cursorSettings, keystrokeOverlay: keystrokeOverlaySettings } =
		useEditorAppearance().settings;
	const handleSourceFallbackLoadError = useCallback((error: unknown) => {
		toast.warning(
			`Could not load companion audio source: ${summarizeErrorMessage(getErrorMessage(error))}`,
			{ duration: 10000 },
		);
	}, []);
	const cursor = useCursorTelemetry({
		videoPath,
		videoSourcePath,
		duration,
		loopCursor: cursorSettings.loop,
		cursorFreezeAtEndSeconds: cursorSettings.freezeAtEndSeconds,
		timeline,
		freshZoom,
	});
	const keystrokes = useKeystrokeTelemetry(videoSourcePath);
	const projection = useTimelineProjection({
		timeline,
		duration,
		ids,
	});
	const keystrokeOverlay = useKeystrokeOverlay(
		keystrokes,
		timeline.edit.clipRegions,
		keystrokeOverlaySettings,
	);
	const audio = useVideoEditorAudio({
		currentSourcePath,
		selectedClipId: timeline.selectedClipId,
		sourceAudioTrackSettingsByClip: timeline.edit.sourceAudioTrackSettingsByClip,
		defaultSourceAudioTrackSettings: timeline.edit.defaultSourceAudioTrackSettings,
		update: timeline.update,
		sourceAudioFallbackRefreshKey: timeline.sourceAudioFallbackRefreshKey,
		micNoiseRemoval: timeline.edit.micNoiseRemoval,
		summarizeErrorMessage,
		onSourceFallbackLoadError: handleSourceFallbackLoadError,
	});
	const playback = useEditorPlaybackControls({
		videoPlaybackRef,
		timelineRef,
		timelineDuration: projection.timelineDuration,
	});
	const captionCommands = useCaptionCommands({
		clipRegions: timeline.edit.clipRegions,
		autoCaptions: timeline.edit.autoCaptions,
		update: timeline.update,
		select: timeline.select,
		setSelection: timeline.setSelection,
		setActiveEffectSection,
		videoPlaybackRef,
		mapSourceTimeToTimelineTime: projection.mapSourceTimeToTimelineTime,
		handleSeek: playback.handleSeek,
	});
	const transcriptCommands = useTranscriptEditCommands({
		timeline,
		ids,
		videoPlaybackRef,
		mapSourceTimeToTimelineTime: projection.mapSourceTimeToTimelineTime,
		handleSeek: playback.handleSeek,
		t,
	});
	const silenceRemoval = useSilenceRemoval({
		timeline,
		ids,
		videoPlaybackRef,
		currentSourcePath,
		duration,
		audio,
		trackSettings: timeline.edit.defaultSourceAudioTrackSettings,
		t,
	});
	const zoomCommands = useZoomRegionCommands({
		select: timeline.select,
		videoPath,
		update: timeline.update,
		selectedZoomId: selectedIdOf(timeline.selection, "zoom"),
		setActiveEffectSection,
		ids,
		freshZoom,
	});
	const handleSelectAnnotation = useCallback(
		(id: string | null) => timeline.select("annotation", id),
		[timeline.select],
	);
	const autoZoom = useFreshRecordingAutoZoom({
		videoPath,
		loading,
		isPreviewReady,
		duration,
		cursorTelemetryCount: timeline.cursorTelemetry.length,
		normalizedCursorTelemetry: cursor.normalizedCursorTelemetry,
		zoomRegions: timeline.edit.zoomRegions,
		setAutoSuggestZoomsTrigger,
		freshZoom,
	});
	const clipCommands = useClipRegionCommands({
		timeline,
		sourceDurationMs: duration * 1000,
		clipRegions: timeline.edit.clipRegions,
		selectedClipId: timeline.selectedClipId,
		ids,
		t,
	});
	const audioCommands = useAudioRegionCommands({
		select: timeline.select,
		update: timeline.update,
		selectedAudioId: selectedIdOf(timeline.selection, "audio"),
		setActiveEffectSection,
		ids,
	});
	const annotationCommands = useAnnotationRegionCommands({
		select: timeline.select,
		update: timeline.update,
		selectedAnnotationId: selectedIdOf(timeline.selection, "annotation"),
		ids,
		t,
	});

	useEditorGlobalInteractions({
		timeline,
		videoPlaybackRef,
		shortcuts,
		handleUndo: history.handleUndo,
		handleRedo: history.handleRedo,
		startPlayback: playback.startPlayback,
	});

	const renderTimeline = useRenderTimeline(
		timeline.edit,
		projection.effectiveSpeedRegions,
		cursor.effectiveCursorTelemetry,
		keystrokeOverlay,
	);

	const allCaptionCommands = useMemo(
		() => ({ ...captionCommands, ...transcriptCommands }),
		[captionCommands, transcriptCommands],
	);
	const allAudioCommands = useMemo(
		() => ({ ...audioCommands, silenceRemoval }),
		[audioCommands, silenceRemoval],
	);
	const { handleAutoSuggestZoomsConsumed } = autoZoom;
	return useMemo(
		() => ({
			cursor,
			keystrokes,
			renderTimeline,
			projection,
			audio,
			playback,
			captionCommands: allCaptionCommands,
			zoomCommands,
			clipCommands,
			audioCommands: allAudioCommands,
			annotationCommands,
			handleSelectAnnotation,
			handleAutoSuggestZoomsConsumed,
		}),
		[
			cursor,
			keystrokes,
			renderTimeline,
			projection,
			audio,
			playback,
			allCaptionCommands,
			zoomCommands,
			clipCommands,
			allAudioCommands,
			annotationCommands,
			handleSelectAnnotation,
			handleAutoSuggestZoomsConsumed,
		],
	);
}

/** The editing commands and derived timeline as the editor root hands them to the panels. */
export type TimelineEditing = ReturnType<typeof useTimelineEditingController>;
