import { type MouseEvent, useCallback, useState } from "react";
import {
	type ClipPresentation,
	getPlayheadDisplayTime,
	getTimeAtClipSeam,
} from "../../core/clipPresentation";
import { useGhostLane } from "./useGhostLane";

interface TimelineHoverParams {
	clipPresentation: ClipPresentation[];
	direction: string;
	sidebarWidth: number;
	rangeStart: number;
	rangeEnd: number;
	videoDurationMs: number;
	onAddZoomAtMs?: (startMs: number) => void;
	canPlaceZoomAtMs?: (startMs: number) => boolean;
	onAddCaptionAtMs?: (startMs: number) => void;
	canPlaceCaptionAtMs?: (startMs: number) => boolean;
	resolveCaptionSpanAtMs?: (startMs: number) => { start: number; end: number } | null;
	captionsEnabled?: boolean;
	captionQuickAddEnabled?: boolean;
	isDragging: boolean;
	valueToPixels: (value: number) => number;
}

/**
 * Pointer hover over the whole timeline: the ghost playhead under the cursor, plus the add
 * ghosts of the zoom and caption lanes.
 */
export function useTimelineHover({
	clipPresentation,
	direction,
	sidebarWidth,
	rangeStart,
	rangeEnd,
	videoDurationMs,
	onAddZoomAtMs,
	canPlaceZoomAtMs,
	onAddCaptionAtMs,
	canPlaceCaptionAtMs,
	resolveCaptionSpanAtMs,
	captionsEnabled,
	captionQuickAddEnabled = true,
	isDragging,
	valueToPixels,
}: TimelineHoverParams) {
	const [isTimelineHovered, setIsTimelineHovered] = useState(false);
	const [timelineHoverMs, setTimelineHoverMs] = useState<number | null>(null);

	const visibleDurationMs = Math.max(1, rangeEnd - rangeStart);

	const updateTimelineHoverTime = useCallback(
		(clientX: number, rect: DOMRect) => {
			const contentWidth = Math.max(1, rect.width - sidebarWidth);
			const contentX =
				direction === "rtl"
					? rect.right - sidebarWidth - clientX
					: clientX - rect.left - sidebarWidth;
			if (contentX < 0) {
				// The pointer is over the track headers, not over the timeline.
				setTimelineHoverMs(null);
				return;
			}
			const clampedX = Math.min(contentX, contentWidth);
			const ratio = clampedX / contentWidth;
			const nextMs = rangeStart + ratio * visibleDurationMs;
			setTimelineHoverMs(
				getTimeAtClipSeam(Math.max(0, Math.min(nextMs, videoDurationMs)), clipPresentation),
			);
		},
		[direction, rangeStart, sidebarWidth, videoDurationMs, visibleDurationMs, clipPresentation],
	);

	const handleTimelineMouseEnter = useCallback(
		(event: MouseEvent<HTMLDivElement>) => {
			setIsTimelineHovered(true);
			updateTimelineHoverTime(event.clientX, event.currentTarget.getBoundingClientRect());
		},
		[updateTimelineHoverTime],
	);

	const handleTimelineMouseMove = useCallback(
		(event: MouseEvent<HTMLDivElement>) => {
			if (!isTimelineHovered) setIsTimelineHovered(true);
			updateTimelineHoverTime(event.clientX, event.currentTarget.getBoundingClientRect());
		},
		[isTimelineHovered, updateTimelineHoverTime],
	);

	const laneParams = {
		clipPresentation,
		direction,
		rangeStart,
		visibleDurationMs,
		videoDurationMs,
		valueToPixels,
		isDragging,
	};
	const zoom = useGhostLane("zoom", {
		...laneParams,
		enabled: true,
		onAddAtMs: onAddZoomAtMs,
		canPlaceAtMs: canPlaceZoomAtMs,
	});
	const caption = useGhostLane("caption", {
		...laneParams,
		enabled: Boolean(captionsEnabled) && captionQuickAddEnabled,
		onAddAtMs: onAddCaptionAtMs,
		canPlaceAtMs: canPlaceCaptionAtMs,
		resolveGhostSpanMs: resolveCaptionSpanAtMs,
	});

	const resetZoomLane = zoom.reset;
	const resetCaptionLane = caption.reset;
	const handleTimelineMouseLeave = useCallback(() => {
		setIsTimelineHovered(false);
		setTimelineHoverMs(null);
		resetZoomLane();
		resetCaptionLane();
	}, [resetZoomLane, resetCaptionLane]);

	const timelineGhostOffsetPx =
		timelineHoverMs === null
			? 0
			: valueToPixels(
					Math.max(
						0,
						getPlayheadDisplayTime(timelineHoverMs, clipPresentation) - rangeStart,
					),
				);

	return {
		canShowGhostPlayhead: isTimelineHovered && timelineHoverMs !== null,
		timelineGhostOffsetPx,
		handleTimelineMouseEnter,
		handleTimelineMouseMove,
		handleTimelineMouseLeave,
		zoomLane: zoom.lane,
		captionLane: caption.lane,
	};
}
