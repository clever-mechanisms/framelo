import { type ForwardedRef, forwardRef, memo, useMemo, useRef } from "react";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import { formatBinding } from "@/lib/shortcuts";
import { getPlayheadTimeMs } from "../videoPlayback/playheadStore";
import { CuttingHelpDialog } from "./components/help/CuttingHelpDialog";
import KeyframeMarkers from "./components/markers/KeyframeMarkers";
import { TimelineToolbar } from "./components/toolbar/TimelineToolbar";
import TimelineCanvas from "./components/viewport/TimelineCanvas";
import { TimelineEmptyState } from "./components/viewport/TimelineEmptyState";
import { TimelineLanesScroller } from "./components/viewport/TimelineLanesScroller";
import TimelineWrapper from "./components/wrapper/TimelineWrapper";
import { calculateTimelineScale } from "./core/time";
import type { TimelineEditorHandle, TimelineEditorProps } from "./core/timelineTypes";
import { buildZoomActivityTicks } from "./core/zoomActivityTicks";
import { useSelectedLaneScroll } from "./hooks/useSelectedLaneScroll";
import { useTimelineDragPreview } from "./hooks/useTimelineDragPreview";
import { useTimelineEditorRuntime } from "./hooks/useTimelineEditorRuntime";
import { useTimelineRange } from "./hooks/useTimelineRange";
import { useTimelineSelectHandlers } from "./hooks/useTimelineSelectHandlers";
import { useTimelineSourceAudioTracks } from "./hooks/useTimelineSourceAudioTracks";
import { useTimelineTrackActions } from "./hooks/useTimelineTrackActions";
import { useTimelineZoomLevel } from "./hooks/useTimelineZoomLevel";

export type { TimelineEditorHandle, TimelineEditorProps };

function TimelineEditorView(editor: TimelineEditorProps, ref: ForwardedRef<TimelineEditorHandle>) {
	const { videoDuration } = editor;
	const totalMs = useMemo(() => Math.max(0, Math.round(videoDuration * 1000)), [videoDuration]);
	const timelineScale = useMemo(() => calculateTimelineScale(videoDuration), [videoDuration]);
	const safeMinDurationMs = useMemo(
		() =>
			totalMs > 0
				? Math.min(timelineScale.minItemDurationMs, totalMs)
				: timelineScale.minItemDurationMs,
		[timelineScale.minItemDurationMs, totalMs],
	);

	const zoomActivityTicks = useMemo(
		() =>
			buildZoomActivityTicks(
				editor.cursorTelemetry,
				editor.keystrokeTimesMs,
				editor.clipRegions,
			),
		[editor.cursorTelemetry, editor.keystrokeTimesMs, editor.clipRegions],
	);
	const timelineContainerRef = useRef<HTMLDivElement>(null);
	const isTimelineFocusedRef = useRef(false);
	const { setRange, clampedRange, handleTimelineWheel } = useTimelineRange({
		totalMs,
		timelineContainerRef,
	});
	const dragPreview = useTimelineDragPreview(editor.clipRegions, editor.zoomRegions);
	const { shortcuts: keyShortcuts } = useShortcuts();
	const { sourceAudioTracks, isLoading } = useTimelineSourceAudioTracks(editor);

	const runtime = useTimelineEditorRuntime({
		...editor,
		captionCues: editor.captionRegions,
		ref,
		totalMs,
		getCurrentTimeMs: getPlayheadTimeMs,
		safeMinDurationMs,
		keyShortcuts,
		isTimelineFocusedRef,
	});
	useSelectedLaneScroll({
		...editor,
		containerRef: timelineContainerRef,
		timelineItems: runtime.timelineItems,
	});
	const tracks = useTimelineTrackActions({ ...editor, ...runtime, keyShortcuts });
	const splitShortcut = formatBinding(keyShortcuts.splitClip);
	const { zoomLevel, handleZoomLevelChange } = useTimelineZoomLevel({
		totalMs,
		minVisibleRangeMs: timelineScale.minVisibleRangeMs,
		clampedRange,
		setRange,
	});
	const selectHandlers = useTimelineSelectHandlers(runtime);

	if (!videoDuration) return <TimelineEmptyState />;

	return (
		<div className="flex-1 min-h-0 flex flex-col bg-transparent overflow-hidden">
			<TimelineToolbar
				splitShortcut={splitShortcut}
				onSplit={runtime.handleSplitClip}
				onAddAnnotationLayer={tracks.handleAddAnnotationLayer}
				onAddAudioLayer={tracks.handleAddAudioLayer}
				zoomLevel={zoomLevel}
				onZoomLevelChange={handleZoomLevelChange}
			/>
			<CuttingHelpDialog
				open={tracks.cuttingHelpOpen}
				onOpenChange={tracks.setCuttingHelpOpen}
				splitShortcut={splitShortcut}
			/>
			<TimelineLanesScroller
				containerRef={timelineContainerRef}
				focusedRef={isTimelineFocusedRef}
				onBackgroundClick={() => {
					runtime.setSelectedKeyframeId(null);
					runtime.setSelectAllBlocksActive(false);
				}}
				onWheel={handleTimelineWheel}
			>
				<TimelineWrapper
					range={clampedRange}
					videoDuration={videoDuration}
					hasOverlap={runtime.hasOverlap}
					onRangeChange={setRange}
					minItemDurationMs={timelineScale.minItemDurationMs}
					minVisibleRangeMs={timelineScale.minVisibleRangeMs}
					onItemSpanChange={runtime.handleItemSpanChange}
					resolveTargetRowId={runtime.getResolvedDropRowId}
					allRegionSpans={runtime.allRegionSpans}
					onDraggingChange={dragPreview.setIsDragging}
					onLiveSpanPreviewChange={dragPreview.handleLiveSpanPreviewChange}
				>
					<KeyframeMarkers
						keyframes={runtime.keyframes}
						selectedKeyframeId={runtime.selectedKeyframeId}
						setSelectedKeyframeId={runtime.setSelectedKeyframeId}
						onKeyframeMove={runtime.handleKeyframeMove}
						videoDurationMs={totalMs}
						timelineRef={timelineContainerRef}
					/>
					<TimelineCanvas
						videoPath={editor.videoPath}
						items={runtime.timelineItems}
						zoomInDurationMs={editor.zoomInDurationMs}
						zoomOutDurationMs={editor.zoomOutDurationMs}
						zoomActivityTicks={zoomActivityTicks}
						videoDurationMs={totalMs}
						onSeek={editor.onSeek}
						onAddZoomAtMs={runtime.addZoomAtMs}
						canPlaceZoomAtMs={runtime.canPlaceZoomAtMs}
						onAddCaptionAtMs={runtime.addCaptionAtMs}
						canPlaceCaptionAtMs={runtime.canPlaceCaptionAtMs}
						resolveCaptionSpanAtMs={runtime.resolveCaptionSpanAtMs}
						captionsEnabled={editor.captionsEnabled}
						captionQuickAddEnabled={editor.captionQuickAddEnabled}
						selection={editor.selection}
						selectHandlers={selectHandlers}
						selectAllBlocksActive={runtime.selectAllBlocksActive}
						onClearBlockSelection={runtime.clearSelectedBlocks}
						keyframes={runtime.keyframes}
						sourceAudioTracks={sourceAudioTracks}
						getSourceAudioTrackSettingsForClip={
							editor.getSourceAudioTrackSettingsForClip
						}
						showSourceAudioTrack={editor.showSourceAudioTrack}
						liveSpanPreviewById={dragPreview.previewSpans}
						liveHiddenItemIds={dragPreview.liveHiddenItemIds}
						isDragging={dragPreview.isDragging}
						isLoading={isLoading}
						trackActions={tracks.trackActions}
					/>
				</TimelineWrapper>
			</TimelineLanesScroller>
		</div>
	);
}

const TimelineEditor = memo(forwardRef(TimelineEditorView));

TimelineEditor.displayName = "TimelineEditor";

export default TimelineEditor;
