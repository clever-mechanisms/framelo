import { useEffect } from "react";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { normalizeRegionSpan } from "../core/spans";

type SpanChangeHandler = (id: string, span: { start: number; end: number }) => void;

interface UseTimelineNormalizationParams {
	totalMs: number;
	safeMinDurationMs: number;
	zoomRegions: ZoomRegion[];
	audioRegions: AudioRegion[];
	onZoomSpanChange: SpanChangeHandler;
	onAudioSpanChange: SpanChangeHandler;
}

/** Hands `onSpanChange` the clamped span of every region outside the timeline or too short. */
function reportSpansToNormalize(
	regions: ReadonlyArray<{ id: string; startMs: number; endMs: number }>,
	totalMs: number,
	minDurationMs: number,
	onSpanChange: SpanChangeHandler,
) {
	for (const region of regions) {
		const normalized = normalizeRegionSpan({
			startMs: region.startMs,
			endMs: region.endMs,
			totalMs,
			minDurationMs,
		});

		if (normalized.start !== region.startMs || normalized.end !== region.endMs) {
			onSpanChange(region.id, normalized);
		}
	}
}

export function useTimelineNormalization({
	totalMs,
	safeMinDurationMs,
	zoomRegions,
	audioRegions,
	onZoomSpanChange,
	onAudioSpanChange,
}: UseTimelineNormalizationParams) {
	useEffect(() => {
		if (totalMs === 0 || safeMinDurationMs <= 0) {
			return;
		}

		reportSpansToNormalize(zoomRegions, totalMs, safeMinDurationMs, onZoomSpanChange);
		reportSpansToNormalize(audioRegions, totalMs, safeMinDurationMs, onAudioSpanChange);
	}, [
		totalMs,
		safeMinDurationMs,
		zoomRegions,
		audioRegions,
		onZoomSpanChange,
		onAudioSpanChange,
	]);
}
