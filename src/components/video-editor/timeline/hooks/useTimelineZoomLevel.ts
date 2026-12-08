import type { Range } from "dnd-timeline";
import { type Dispatch, type SetStateAction, useCallback, useMemo } from "react";
import { getPlayheadTimeMs } from "../../videoPlayback/playheadStore";
import { getRangeForTimelineZoomLevel, getTimelineZoomLevel } from "../core/timelineZoom";
import { clampRange } from "../dnd/engine";

interface TimelineZoomLevelParams {
	totalMs: number;
	minVisibleRangeMs: number;
	clampedRange: Range;
	setRange: Dispatch<SetStateAction<Range>>;
}

/** The toolbar's zoom slider: the visible range as a level, and a change anchored on the playhead. */
export function useTimelineZoomLevel({
	totalMs,
	minVisibleRangeMs,
	clampedRange,
	setRange,
}: TimelineZoomLevelParams) {
	const zoomBounds = useMemo(
		() => ({ totalMs, minVisibleRangeMs }),
		[minVisibleRangeMs, totalMs],
	);
	const zoomLevel = getTimelineZoomLevel(clampedRange, zoomBounds);
	const handleZoomLevelChange = useCallback(
		(level: number) => {
			const anchorMs = getPlayheadTimeMs();
			setRange((previous) =>
				clampRange(
					getRangeForTimelineZoomLevel(level, previous, {
						...zoomBounds,
						anchorMs,
					}),
					zoomBounds,
				),
			);
		},
		[setRange, zoomBounds],
	);
	return { zoomLevel, handleZoomLevelChange };
}
