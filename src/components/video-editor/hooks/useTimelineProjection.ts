import { useCallback, useEffect, useMemo } from "react";
import type { EditorIds } from "@/lib/scene/editorIds";
import {
	getTimelineDurationMs,
	mapSourceTimeToTimelineTime,
	mapTimelineTimeToSourceTime,
} from "@/lib/scene/model/clips";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { projectCaptionCues } from "../captions/captionTimeline";
import { mergeClipSpeedRegions } from "../clips/clipSpeedChange";
import type { TimelineState } from "../state/useTimelineState";

type Input = {
	timeline: TimelineState;
	duration: number;
	ids: EditorIds;
};

/**
 * Lays the clips over the source once its length is known (`initFromSource`) and derives the
 * timeline views from them: the time mappings, the projected captions, the duration and speeds.
 */
export function useTimelineProjection({ timeline, duration, ids }: Input) {
	const { clipRegions, speedRegions, autoCaptions } = timeline.edit;
	const { initFromSource } = timeline;
	const { durationMs: knownDurationMs, clipsSetUp } = timeline.source;
	const sourceDurationMs = Math.round(duration * 1000);
	const setUpPending = !clipsSetUp && sourceDurationMs > 0;

	useEffect(() => {
		if (sourceDurationMs !== knownDurationMs || setUpPending) initFromSource(sourceDurationMs);
	}, [sourceDurationMs, knownDurationMs, setUpPending, initFromSource]);
	// The clips a setup lays over a source take ids; new clips must not take them again.
	useEffect(() => ids.countPast({ clipRegions }), [clipRegions, ids]);

	const toSourceTime = useCallback(
		(timeMs: number) => mapTimelineTimeToSourceTime(timeMs, clipRegions),
		[clipRegions],
	);
	const toTimelineTime = useCallback(
		(timeMs: number) => mapSourceTimeToTimelineTime(timeMs, clipRegions),
		[clipRegions],
	);
	const effectiveCaptionRegions = useMemo(
		() => projectCaptionCues(autoCaptions, clipRegions),
		[autoCaptions, clipRegions],
	);
	const timelineDuration = useMemo(
		() => getTimelineDurationMs(clipRegions, clipsSetUp ? 0 : duration * 1000) / 1000,
		[clipRegions, clipsSetUp, duration],
	);
	const effectiveSpeedRegions = useMemo<SpeedRegion[]>(
		() => mergeClipSpeedRegions(speedRegions, clipRegions),
		[clipRegions, speedRegions],
	);

	return useMemo(
		() => ({
			mapTimelineTimeToSourceTime: toSourceTime,
			mapSourceTimeToTimelineTime: toTimelineTime,
			effectiveCaptionRegions,
			timelineDuration,
			effectiveSpeedRegions,
		}),
		[
			toSourceTime,
			toTimelineTime,
			effectiveCaptionRegions,
			timelineDuration,
			effectiveSpeedRegions,
		],
	);
}
