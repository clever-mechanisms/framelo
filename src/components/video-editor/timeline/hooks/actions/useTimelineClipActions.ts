import { useCallback } from "react";

interface UseTimelineClipActionsParams {
	timeline: {
		videoDuration: number;
		totalMs: number;
		/** Reads the playhead (ms) at action time; must be stable. */
		getCurrentTimeMs: () => number;
	};
	onClipSplit?: (splitMs: number) => void;
}

/** Splits the clip under the playhead. */
export function useTimelineClipActions({
	timeline: { videoDuration, totalMs, getCurrentTimeMs },
	onClipSplit,
}: UseTimelineClipActionsParams) {
	const handleSplitClip = useCallback(() => {
		if (!videoDuration || videoDuration === 0 || totalMs === 0 || !onClipSplit) {
			return;
		}
		onClipSplit(getCurrentTimeMs());
	}, [videoDuration, totalMs, getCurrentTimeMs, onClipSplit]);

	return { handleSplitClip };
}
