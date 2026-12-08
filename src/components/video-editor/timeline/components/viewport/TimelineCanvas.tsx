import { useTimelineContext } from "dnd-timeline";
import { useCallback, useMemo, useRef } from "react";
import type {
	SourceAudioTrackSettings,
	SourceAudioTrackWithPeaks,
} from "@/lib/scene/model/audioTypes";
import { useTimelinePresentation } from "../../core/TimelinePresentation";
import type { TimelineSelectHandlers, TimelineSelection } from "../../core/timelineSelection";
import type { TimelineRenderItem } from "../../core/timelineTypes";
import type { ZoomLaneVisuals } from "../../core/zoomActivityTicks";
import {
	getTimelineContentMinHeightPx,
	getTimelineRowsMinHeightPx,
	TIMELINE_AXIS_HEIGHT_PX,
} from "../../timelineLayout";
import PlaybackCursor from "../playhead/PlaybackCursor";
import type { TimelineTrackActions } from "../tracks/TrackHeader";
import { countTimelineLanes } from "../tracks/trackLanes";
import { TimelineCanvasRows } from "./TimelineCanvasRows";
import { useTimelineHover } from "./useTimelineHover";
import { useTimelineSeekInteractions } from "./useTimelineSeekInteractions";

interface TimelineCanvasProps extends ZoomLaneVisuals {
	videoPath?: string | null;
	items: TimelineRenderItem[];
	videoDurationMs: number;
	onSeek?: (time: number) => void;
	canPlaceZoomAtMs?: (startMs: number) => boolean;
	onAddZoomAtMs?: (startMs: number) => void;
	onAddCaptionAtMs?: (startMs: number) => void;
	canPlaceCaptionAtMs?: (startMs: number) => boolean;
	resolveCaptionSpanAtMs?: (startMs: number) => { start: number; end: number } | null;
	captionsEnabled?: boolean;
	captionQuickAddEnabled?: boolean;
	/** The highlighted block. */
	selection: TimelineSelection;
	/** Select callbacks per block kind. */
	selectHandlers?: TimelineSelectHandlers;
	selectAllBlocksActive?: boolean;
	onClearBlockSelection?: () => void;
	keyframes?: { id: string; time: number }[];
	sourceAudioTracks?: SourceAudioTrackWithPeaks[];
	getSourceAudioTrackSettingsForClip?: (clipId: string | null) => SourceAudioTrackSettings;
	showSourceAudioTrack?: boolean;
	liveSpanPreviewById?: Record<string, { start: number; end: number }>;
	liveHiddenItemIds?: string[];
	isDragging?: boolean;
	isLoading?: boolean;
	trackActions?: TimelineTrackActions;
}

/** The thin line that follows the pointer over the lanes. */
function GhostPlayhead({
	direction,
	sidebarWidth,
	offsetPx,
}: {
	direction: string;
	sidebarWidth: number;
	offsetPx: number;
}) {
	const sideProperty = direction === "rtl" ? "right" : "left";
	return (
		<div
			className="absolute top-0 bottom-0 z-[45] pointer-events-none"
			style={{
				[sideProperty === "right" ? "marginRight" : "marginLeft"]: `${sidebarWidth - 1}px`,
			}}
		>
			<div
				className="absolute top-0 bottom-0 w-px bg-foreground/35"
				style={{ [sideProperty]: `${offsetPx}px` }}
			/>
		</div>
	);
}

export default function TimelineCanvas({
	videoPath,
	zoomActivityTicks,
	zoomInDurationMs,
	zoomOutDurationMs,
	items,
	videoDurationMs,
	onSeek,
	onAddZoomAtMs,
	canPlaceZoomAtMs,
	onAddCaptionAtMs,
	canPlaceCaptionAtMs,
	resolveCaptionSpanAtMs,
	captionsEnabled,
	captionQuickAddEnabled,
	selection,
	selectHandlers,
	selectAllBlocksActive = false,
	onClearBlockSelection,
	keyframes = [],
	sourceAudioTracks = [],
	getSourceAudioTrackSettingsForClip,
	showSourceAudioTrack = false,
	liveSpanPreviewById,
	liveHiddenItemIds,
	isDragging = false,
	isLoading = false,
	trackActions,
}: TimelineCanvasProps) {
	const { setTimelineRef, style, sidebarWidth, direction, range, valueToPixels } =
		useTimelineContext();
	const { clips: clipPresentation } = useTimelinePresentation();
	const localTimelineRef = useRef<HTMLDivElement | null>(null);

	const setRefs = useCallback(
		(node: HTMLDivElement | null) => {
			setTimelineRef(node);
			localTimelineRef.current = node;
		},
		[setTimelineRef],
	);

	const { handleTimelineClick, handleTimelineMouseDown } = useTimelineSeekInteractions({
		timelineRef: localTimelineRef,
		clipPresentation,
		videoDurationMs,
		onSeek,
		onClearBlockSelection,
	});

	const sourceAudioLanes = showSourceAudioTrack ? sourceAudioTracks.length : 0;
	const timelineRowCount = useMemo(
		() => countTimelineLanes(items, sourceAudioLanes),
		[items, sourceAudioLanes],
	);
	const hover = useTimelineHover({
		clipPresentation,
		direction,
		sidebarWidth,
		rangeStart: range.start,
		rangeEnd: range.end,
		videoDurationMs,
		onAddZoomAtMs,
		canPlaceZoomAtMs,
		onAddCaptionAtMs,
		canPlaceCaptionAtMs,
		resolveCaptionSpanAtMs,
		captionsEnabled,
		captionQuickAddEnabled,
		isDragging,
		valueToPixels,
	});

	return (
		<div
			ref={setRefs}
			style={{
				...style,
				height: "100%",
				minHeight: getTimelineContentMinHeightPx(timelineRowCount),
				overflow: "visible",
			}}
			className="select-none bg-editor-bg relative cursor-pointer group flex flex-col"
			onMouseDown={handleTimelineMouseDown}
			onClick={handleTimelineClick}
			onMouseEnter={hover.handleTimelineMouseEnter}
			onMouseMove={hover.handleTimelineMouseMove}
			onMouseLeave={hover.handleTimelineMouseLeave}
		>
			<div aria-hidden="true" style={{ height: TIMELINE_AXIS_HEIGHT_PX, flexShrink: 0 }} />
			<PlaybackCursor
				clips={clipPresentation}
				videoDurationMs={videoDurationMs}
				onSeek={onSeek}
				timelineRef={localTimelineRef}
				keyframes={keyframes}
				isLoading={isLoading}
			/>
			{hover.canShowGhostPlayhead && (
				<GhostPlayhead
					direction={direction}
					sidebarWidth={sidebarWidth}
					offsetPx={hover.timelineGhostOffsetPx}
				/>
			)}

			<div
				className="relative z-10 flex flex-1 min-h-0 flex-col"
				style={{ minHeight: getTimelineRowsMinHeightPx(timelineRowCount) }}
			>
				<TimelineCanvasRows
					videoPath={videoPath}
					items={items}
					zoomActivityTicks={zoomActivityTicks}
					zoomInDurationMs={zoomInDurationMs}
					zoomOutDurationMs={zoomOutDurationMs}
					onSeek={onSeek}
					selection={selection}
					selectHandlers={selectHandlers}
					selectAllBlocksActive={selectAllBlocksActive}
					sourceAudioTracks={sourceAudioTracks}
					getSourceAudioTrackSettingsForClip={getSourceAudioTrackSettingsForClip}
					showSourceAudioTrack={showSourceAudioTrack}
					liveSpanPreviewById={liveSpanPreviewById}
					liveHiddenItemIds={liveHiddenItemIds}
					direction={direction}
					captionsEnabled={captionsEnabled}
					zoomLane={hover.zoomLane}
					captionLane={hover.captionLane}
					trackActions={trackActions}
				/>
			</div>
		</div>
	);
}
