import type { Span } from "dnd-timeline";
import { useCallback, useEffect, useMemo } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomFocus, ZoomRegion } from "@/lib/scene/model/zoom";
import { buildInteractionZoomSuggestions } from "../../zoomSuggestionUtils";
import { timelineNotifications } from "../utils/timelineNotifications";

interface UseTimelineZoomActionsParams {
	timeline: {
		videoDuration: number;
		totalMs: number;
		/** Reads the playhead (ms) at action time; must be stable. */
		getCurrentTimeMs: () => number;
	};
	regions: {
		zoom: ZoomRegion[];
		clip: { startMs: number; endMs: number }[];
	};
	cursorTelemetry: CursorTelemetryPoint[];
	options: {
		disableAutoSuggestedZooms: boolean;
	};
	autoSuggestZoomsTrigger: number;
	onAutoSuggestZoomsConsumed?: () => void;
	onZoomAdded: (span: Span) => void;
	onZoomSuggested?: (span: Span, focus: ZoomFocus) => void;
}

export function useTimelineZoomActions({
	timeline,
	regions,
	cursorTelemetry,
	options,
	autoSuggestZoomsTrigger,
	onAutoSuggestZoomsConsumed,
	onZoomAdded,
	onZoomSuggested,
}: UseTimelineZoomActionsParams) {
	const { videoDuration, totalMs, getCurrentTimeMs } = timeline;
	const { zoom: zoomRegions, clip: clipRegions } = regions;
	const { disableAutoSuggestedZooms } = options;
	const t = useScopedT("timeline");
	const defaultRegionDurationMs = useMemo(() => Math.min(1000, totalMs), [totalMs]);

	const canPlaceZoomAtMs = useCallback(
		(startMs: number) => {
			if (!videoDuration || videoDuration === 0 || totalMs === 0) {
				return false;
			}

			const defaultDuration = Math.min(defaultRegionDurationMs, totalMs);
			if (defaultDuration <= 0) {
				return false;
			}

			const startPos = Math.max(0, Math.min(startMs, totalMs));
			const activeClip =
				clipRegions.length === 0
					? { startMs: 0, endMs: totalMs }
					: clipRegions.find((clip) => startPos >= clip.startMs && startPos < clip.endMs);
			if (!activeClip) {
				return false;
			}

			const sorted = [...zoomRegions].sort((a, b) => a.startMs - b.startMs);
			const nextRegion = sorted.find((region) => region.startMs > startPos);
			const gapToNextClipEdge = activeClip.endMs - startPos;
			const gapToNextRegion = nextRegion ? nextRegion.startMs - startPos : gapToNextClipEdge;
			const availableDuration = Math.min(gapToNextClipEdge, gapToNextRegion);

			const isOverlapping = sorted.some(
				(region) => startPos >= region.startMs && startPos < region.endMs,
			);

			return !isOverlapping && availableDuration >= defaultDuration;
		},
		[videoDuration, totalMs, defaultRegionDurationMs, clipRegions, zoomRegions],
	);

	const addZoomAtMs = useCallback(
		(startMs: number) => {
			if (!videoDuration || videoDuration === 0 || totalMs === 0) {
				return;
			}

			const defaultDuration = Math.min(defaultRegionDurationMs, totalMs);
			if (defaultDuration <= 0) {
				return;
			}

			const startPos = Math.max(0, Math.min(startMs, totalMs));
			if (!canPlaceZoomAtMs(startPos)) {
				timelineNotifications.error(t("zoom.cannotPlace"), t("zoom.existsOrNoSpace"));
				return;
			}

			onZoomAdded({ start: startPos, end: startPos + defaultDuration });
		},
		[videoDuration, totalMs, defaultRegionDurationMs, canPlaceZoomAtMs, onZoomAdded, t],
	);

	const handleAddZoom = useCallback(() => {
		if (!videoDuration || videoDuration === 0 || totalMs === 0) {
			return;
		}

		addZoomAtMs(getCurrentTimeMs());
	}, [videoDuration, totalMs, getCurrentTimeMs, addZoomAtMs]);

	// `quiet` is used for the automatic run after a fresh recording: "nothing found"
	// there is not something the user asked for, so skip those info toasts.
	const handleSuggestZooms = useCallback(
		(quiet?: unknown) => {
			const notifyInfo: typeof timelineNotifications.info = (...args) => {
				if (quiet !== true) timelineNotifications.info(...args);
			};
			if (!videoDuration || videoDuration === 0 || totalMs === 0) {
				return;
			}

			// Turning off automatic zooms only stops the run after a fresh recording;
			// the "Suggest zooms from cursor" button always works.
			if (quiet === true && disableAutoSuggestedZooms) {
				return;
			}

			if (!onZoomSuggested) {
				timelineNotifications.error(t("zoom.suggestHandlerUnavailable"));
				return;
			}

			if (cursorTelemetry.length < 2) {
				notifyInfo(t("zoom.noTelemetry"), t("zoom.recordFirst"));
				return;
			}

			const defaultDuration = Math.min(defaultRegionDurationMs, totalMs);
			if (defaultDuration <= 0) {
				return;
			}

			const result = buildInteractionZoomSuggestions({
				cursorTelemetry,
				totalMs,
				defaultDurationMs: defaultDuration,
				reservedSpans: zoomRegions
					.map((region) => ({ start: region.startMs, end: region.endMs }))
					.sort((a, b) => a.start - b.start),
			});

			if (result.status === "no-telemetry") {
				notifyInfo(t("zoom.noUsableTelemetry"), t("zoom.notEnoughMovement"));
				return;
			}

			if (result.status === "no-interactions") {
				notifyInfo(t("zoom.noInteractionMoments"), t("zoom.tryRecording"));
				return;
			}

			if (result.status === "no-slots" || result.suggestions.length === 0) {
				notifyInfo(t("zoom.noAutoZoomSlots"), t("zoom.dwellPointsOverlap"));
				return;
			}

			for (const region of result.suggestions) {
				onZoomSuggested({ start: region.start, end: region.end }, region.focus);
			}

			const count = result.suggestions.length;
			timelineNotifications.success(
				count === 1
					? t("zoom.addedSuggestionsOne")
					: t("zoom.addedSuggestionsMany", undefined, { count }),
			);
		},
		[
			videoDuration,
			totalMs,
			disableAutoSuggestedZooms,
			onZoomSuggested,
			cursorTelemetry,
			defaultRegionDurationMs,
			zoomRegions,
			t,
		],
	);

	useEffect(() => {
		if (autoSuggestZoomsTrigger <= 0) {
			return;
		}

		onAutoSuggestZoomsConsumed?.();
		handleSuggestZooms(true);
	}, [autoSuggestZoomsTrigger, handleSuggestZooms, onAutoSuggestZoomsConsumed]);

	return {
		defaultRegionDurationMs,
		canPlaceZoomAtMs,
		addZoomAtMs,
		handleAddZoom,
		handleSuggestZooms,
	};
}
