import type { Span } from "dnd-timeline";
import { useCallback } from "react";

interface UseTimelineAnnotationActionsParams {
	timeline: {
		videoDuration: number;
		totalMs: number;
		/** Reads the playhead (ms) at action time; must be stable. */
		getCurrentTimeMs: () => number;
	};
	/** How long a new block is (the zoom default). */
	defaultRegionDurationMs: number;
	onAnnotationAdded?: (span: Span, trackIndex?: number) => void;
}

/** Adds an annotation at the playhead, kept inside the video. */
export function useTimelineAnnotationActions({
	timeline: { videoDuration, totalMs, getCurrentTimeMs },
	defaultRegionDurationMs,
	onAnnotationAdded,
}: UseTimelineAnnotationActionsParams) {
	const handleAddAnnotation = useCallback(
		(trackIndex = 0) => {
			if (!videoDuration || videoDuration === 0 || totalMs === 0 || !onAnnotationAdded) {
				return;
			}

			const defaultDuration = Math.min(defaultRegionDurationMs, totalMs);
			if (defaultDuration <= 0) {
				return;
			}

			const latestStartPos = Math.max(0, totalMs - defaultDuration);
			const startPos = Math.max(0, Math.min(getCurrentTimeMs(), latestStartPos));
			const endPos = Math.min(startPos + defaultDuration, totalMs);
			onAnnotationAdded({ start: startPos, end: endPos }, trackIndex);
		},
		[videoDuration, totalMs, getCurrentTimeMs, defaultRegionDurationMs, onAnnotationAdded],
	);

	return { handleAddAnnotation };
}
