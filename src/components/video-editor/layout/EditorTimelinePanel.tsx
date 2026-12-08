import type { Span } from "dnd-timeline";
import { memo, type RefObject, useCallback, useMemo } from "react";
import {
	resolveSelectedCaptionFragmentId,
	retimeCaptionFragment,
} from "../captions/captionTimeline";
import { useEditingController } from "../controllers/editorControllers";
import {
	useEditorAppearance,
	useEditorProject,
	useEditorRefs,
	useEditorSession,
	useEditorTimeline,
} from "../state/editorStore";
import { selectedIdOf, type TimelineSelection } from "../timeline/core/timelineSelection";
import TimelineEditor from "../timeline/TimelineEditor";
import {
	countTimelineTrackLanes,
	getTimelineContentMinHeightPx,
	getTimelineLaneCount,
} from "../timeline/timelineLayout";
import { usePlayheadSelector } from "../videoPlayback/playheadStore";
import { INSPECTOR_RAIL_COMPACT_HEIGHT_PX } from "./EditorSidebar";

/** The timeline toolbar (36px) and the panel padding (16px) around the lanes. */
const TIMELINE_PANEL_CHROME_PX = 36 + 16;
const TIMELINE_PANEL_MAX_HEIGHT_PX = 316;
/** Never shorter than the toolbar plus the Video and Zoom lanes. */
const TIMELINE_PANEL_FLOOR_PX = TIMELINE_PANEL_CHROME_PX + getTimelineContentMinHeightPx(2);
/** Room the editor area keeps above the timeline: the compact rail and its 12px margins. */
const EDITOR_AREA_MIN_HEIGHT_PX = INSPECTOR_RAIL_COMPACT_HEIGHT_PX + 24;

/**
 * Tall enough to show every lane header and its + without scrolling, growing with the
 * lane count up to the panel's maximum; past that the lanes scroll. In short windows it
 * also leaves room for the whole inspector rail above it (but keeps the Video and Zoom
 * lanes); the other lanes scroll then.
 */
function getTimelinePanelMinHeight(laneCount: number) {
	const lanesPx = Math.min(
		TIMELINE_PANEL_MAX_HEIGHT_PX,
		TIMELINE_PANEL_CHROME_PX + getTimelineContentMinHeightPx(laneCount),
	);
	if (lanesPx <= TIMELINE_PANEL_FLOOR_PX) return lanesPx;
	return `min(${lanesPx}px, max(${TIMELINE_PANEL_FLOOR_PX}px, calc(100% - ${EDITOR_AREA_MIN_HEIGHT_PX}px)))`;
}

/** The timeline under the preview: every track of the edit, over the editor store. */
function EditorTimelinePanelView({ panelRef }: { panelRef?: RefObject<HTMLDivElement | null> }) {
	const timeline = useEditorTimeline();
	const { videoPath, videoSourcePath } = useEditorProject();
	const { timelineRef } = useEditorRefs();
	const { autoSuggestZoomsTrigger } = useEditorSession();
	const disableAutoSuggestedZooms = !useEditorAppearance().autoApplyFreshRecordingAutoZooms;
	const {
		cursor,
		projection,
		playback,
		audio,
		zoomCommands,
		clipCommands,
		audioCommands,
		captionCommands,
		annotationCommands,
		handleSelectAnnotation,
		handleAutoSuggestZoomsConsumed,
	} = useEditingController();
	const { cursorTelemetrySourcePath } = timeline;
	const { normalizedCursorTelemetry } = cursor;
	const { effectiveCaptionRegions } = projection;
	const { handleTimelineSeek } = playback;
	const { handleCaptionRetime, handleSelectCaption, handleCaptionDelete } = captionCommands;
	// The panel does not subscribe to the playhead time itself (that re-rendered the whole
	// timeline on every ~20 Hz playhead commit). The caption highlight follows the playhead
	// through a selector, so the panel re-renders only when the highlighted fragment changes.
	const { selection } = timeline;
	const selectedSourceCaptionId = selectedIdOf(selection, "caption");
	const selectedCaptionId = usePlayheadSelector((timeSeconds) =>
		resolveSelectedCaptionFragmentId(
			effectiveCaptionRegions,
			selectedSourceCaptionId,
			timeSeconds * 1000,
		),
	);
	// The timeline selects a caption by the fragment under the playhead, not by its cue.
	const timelineSelection = useMemo<TimelineSelection>(() => {
		if (selection?.kind !== "caption") return selection;
		return selectedCaptionId ? { kind: "caption", id: selectedCaptionId } : null;
	}, [selection, selectedCaptionId]);
	const handleCaptionSpanChange = useCallback(
		(id: string, span: Span) => {
			const fragment = effectiveCaptionRegions.find((cue) => cue.id === id);
			if (!fragment) return;
			handleCaptionRetime(fragment.sourceCueId, retimeCaptionFragment(fragment, span));
		},
		[effectiveCaptionRegions, handleCaptionRetime],
	);
	const handleSelectCaptionFragment = useCallback(
		(id: string | null) => {
			const fragment = effectiveCaptionRegions.find((cue) => cue.id === id);
			handleSelectCaption(fragment?.sourceCueId ?? null);
			if (fragment) handleTimelineSeek(fragment.startMs / 1000);
		},
		[effectiveCaptionRegions, handleSelectCaption, handleTimelineSeek],
	);
	const handleCaptionFragmentDelete = useCallback(
		(id: string) => {
			const fragment = effectiveCaptionRegions.find((cue) => cue.id === id);
			if (fragment) handleCaptionDelete(fragment.sourceCueId);
		},
		[effectiveCaptionRegions, handleCaptionDelete],
	);
	const showSourceAudioTrack = timeline.edit.clipRegions.some((clip) => clip.showSourceAudio);
	const laneCount = getTimelineLaneCount({
		annotationLanes: countTimelineTrackLanes(timeline.edit.annotationRegions),
		audioLanes: countTimelineTrackLanes(timeline.edit.audioRegions),
		sourceAudioLanes: showSourceAudioTrack ? audio.sourceAudioTrackMeta.length : 0,
	});

	return (
		<div
			ref={panelRef}
			tabIndex={-1}
			data-timeline-panel
			className="outline-none flex flex-shrink-0 flex-col bg-transparent px-4 pb-3 pt-1"
			// The extra 36px holds the timeline toolbar above the tracks.
			style={{
				height: "calc(22% + 36px)",
				minHeight: getTimelinePanelMinHeight(laneCount),
				maxHeight: TIMELINE_PANEL_MAX_HEIGHT_PX,
			}}
		>
			<TimelineEditor
				ref={timelineRef}
				videoDuration={projection.timelineDuration}
				onSeek={handleTimelineSeek}
				videoPath={videoPath}
				videoSourcePath={videoSourcePath}
				cursorTelemetrySourcePath={cursorTelemetrySourcePath}
				cursorTelemetry={normalizedCursorTelemetry}
				autoSuggestZoomsTrigger={autoSuggestZoomsTrigger}
				onAutoSuggestZoomsConsumed={handleAutoSuggestZoomsConsumed}
				disableAutoSuggestedZooms={disableAutoSuggestedZooms}
				zoomRegions={timeline.edit.zoomRegions}
				onZoomAdded={zoomCommands.handleZoomAdded}
				onZoomSuggested={zoomCommands.handleZoomSuggested}
				onZoomSpanChange={zoomCommands.handleZoomSpanChange}
				onZoomDelete={zoomCommands.handleZoomDelete}
				selection={timelineSelection}
				onClearSelection={timeline.clearSelection}
				onSelectZoom={zoomCommands.handleSelectZoom}
				clipRegions={timeline.edit.clipRegions}
				onClipSplit={clipCommands.handleClipSplit}
				onClipDelete={clipCommands.handleClipDelete}
				onClipSpanChange={clipCommands.handleClipSpanChange}
				onSelectClip={clipCommands.handleSelectClip}
				audioRegions={timeline.edit.audioRegions}
				onAudioAdded={audioCommands.handleAudioAdded}
				onAudioSpanChange={audioCommands.handleAudioSpanChange}
				onAudioDelete={audioCommands.handleAudioDelete}
				onSelectAudio={audioCommands.handleSelectAudio}
				captionRegions={effectiveCaptionRegions}
				onCaptionSpanChange={handleCaptionSpanChange}
				onSelectCaption={handleSelectCaptionFragment}
				onCaptionDelete={handleCaptionFragmentDelete}
				onCaptionAdded={captionCommands.handleCaptionAdded}
				captionsEnabled={timeline.edit.autoCaptionSettings.enabled}
				captionQuickAddEnabled={timeline.edit.autoCaptionSettings.timelineQuickAdd}
				annotationRegions={timeline.edit.annotationRegions}
				onAnnotationAdded={annotationCommands.handleAnnotationAdded}
				onAnnotationSpanChange={annotationCommands.handleAnnotationSpanChange}
				onAnnotationDelete={annotationCommands.handleAnnotationDelete}
				onSelectAnnotation={handleSelectAnnotation}
				showSourceAudioTrack={showSourceAudioTrack}
				sourceAudioResourceVersion={timeline.sourceAudioFallbackRefreshKey}
				getSourceAudioTrackSettingsForClip={audio.getSourceAudioTrackSettingsForClip}
				onSourceAudioAvailabilityChange={timeline.setHasClipSourceAudio}
				onSourceAudioTracksMetaChange={audio.onSourceAudioTracksMetaChange}
			/>
		</div>
	);
}

/** Memoized: the shell re-renders on project changes; this panel only on its own. */
export const EditorTimelinePanel = memo(EditorTimelinePanelView);
