import type { Span } from "dnd-timeline";
import { memo, useCallback, useMemo } from "react";
import type {
	SourceAudioTrackSettings,
	SourceAudioTrackWithPeaks,
} from "@/lib/scene/model/audioTypes";
import { getRegionDisplaySpan } from "../../core/clipPresentation";
import { useTimelinePresentation } from "../../core/TimelinePresentation";
import type { TimelineSelectHandlers, TimelineSelection } from "../../core/timelineSelection";
import type { TimelineRenderItem } from "../../core/timelineTypes";
import type { ZoomLaneVisuals } from "../../core/zoomActivityTicks";
import type { TimelineTrackActions } from "../tracks/TrackHeader";
import { TrackLaneRow } from "../tracks/TrackLaneRow";
import { buildTrackLanes, groupTimelineItems, type TrackLaneContext } from "../tracks/trackLanes";
import type { GhostLane } from "./useGhostLane";

interface TimelineCanvasRowsProps extends ZoomLaneVisuals {
	videoPath?: string | null;
	items: TimelineRenderItem[];
	onSeek?: (time: number) => void;
	selection: TimelineSelection;
	selectHandlers?: TimelineSelectHandlers;
	selectAllBlocksActive: boolean;
	sourceAudioTracks: SourceAudioTrackWithPeaks[];
	getSourceAudioTrackSettingsForClip?: (clipId: string | null) => SourceAudioTrackSettings;
	showSourceAudioTrack: boolean;
	liveSpanPreviewById?: Record<string, Span>;
	liveHiddenItemIds?: string[];
	direction: string;
	captionsEnabled?: boolean;
	zoomLane: GhostLane;
	captionLane: GhostLane;
	trackActions?: TimelineTrackActions;
}

/** Every timeline row, top to bottom. Memoized: it skips the playhead and hover-only renders. */
export const TimelineCanvasRows = memo(function TimelineCanvasRows({
	videoPath,
	zoomActivityTicks,
	zoomInDurationMs,
	zoomOutDurationMs,
	items,
	onSeek,
	selection,
	selectHandlers,
	selectAllBlocksActive,
	sourceAudioTracks,
	getSourceAudioTrackSettingsForClip,
	showSourceAudioTrack,
	liveSpanPreviewById,
	liveHiddenItemIds,
	direction,
	captionsEnabled,
	zoomLane,
	captionLane,
	trackActions,
}: TimelineCanvasRowsProps) {
	const hiddenIds = useMemo(() => new Set(liveHiddenItemIds ?? []), [liveHiddenItemIds]);
	// A mask keyframe diamond: select its annotation and put the playhead on the keyframe.
	const onSelectAnnotation = selectHandlers?.annotation;
	const handleKeyframeClick = useCallback(
		(id: string, timeMs: number) => {
			onSelectAnnotation?.(id);
			onSeek?.(timeMs / 1000);
		},
		[onSelectAnnotation, onSeek],
	);
	const groups = useMemo(() => groupTimelineItems(items), [items]);

	const { clips } = useTimelinePresentation();
	const clipPresentation = useMemo(
		() =>
			groups.clipItems.map((item) => ({
				...item,
				displaySpan: getRegionDisplaySpan(item.span, clips),
			})),
		[groups.clipItems, clips],
	);
	const lanes = useMemo(
		() =>
			buildTrackLanes(
				groups,
				showSourceAudioTrack ? sourceAudioTracks : [],
				Boolean(captionsEnabled),
			),
		[groups, showSourceAudioTrack, sourceAudioTracks, captionsEnabled],
	);

	const context: TrackLaneContext = {
		zoomActivityTicks,
		zoomInDurationMs,
		zoomOutDurationMs,
		selection,
		selectHandlers,
		selectAllBlocksActive,
		clipPresentation,
		direction,
		videoPath,
		hiddenIds,
		liveSpanPreviewById,
		getSourceAudioTrackSettingsForClip,
		onKeyframeClick: handleKeyframeClick,
		trackActions,
		ghostLanes: { zoom: zoomLane, caption: captionLane },
	};
	return lanes.map((lane) => <TrackLaneRow key={lane.rowId} lane={lane} context={context} />);
});
