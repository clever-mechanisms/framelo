import { useEffect, useMemo, useRef } from "react";
import {
	buildLoopedCursorTelemetry,
	getDisplayedTimelineWindowMs,
} from "@/lib/scene/cursor/cursorLoopTelemetry";
import {
	freezeCursorTelemetryInRanges,
	getCursorFreezeSourceRanges,
} from "@/lib/scene/cursor/cursorVisibility";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";
import type { TimelineState } from "../state/useTimelineState";
import { normalizeCursorTelemetry } from "../timeline/zoomSuggestionUtils";

type UseCursorTelemetryInput = {
	videoPath: string | null;
	videoSourcePath: string | null;
	duration: number;
	loopCursor: boolean;
	cursorFreezeAtEndSeconds: number;
	timeline: TimelineState;
	freshZoom: FreshRecordingAutoZoom;
};

export function useCursorTelemetry({
	videoPath,
	videoSourcePath,
	duration,
	loopCursor,
	cursorFreezeAtEndSeconds,
	timeline,
	freshZoom,
}: UseCursorTelemetryInput) {
	const pendingRetryTimeoutRef = useRef<number | null>(null);
	const { setCursorTelemetry, setCursorTelemetrySourcePath } = timeline;

	useEffect(() => {
		let mounted = true;
		let retryAttempts = 0;
		const scheduleRetry = () => {
			if (!freshZoom.isAwaiting(videoPath) || retryAttempts >= 12) return;
			retryAttempts += 1;
			pendingRetryTimeoutRef.current = window.setTimeout(() => {
				pendingRetryTimeoutRef.current = null;
				if (mounted) void load();
			}, 350);
		};
		async function load() {
			if (!videoPath || !videoSourcePath) {
				if (mounted) {
					setCursorTelemetry([]);
					setCursorTelemetrySourcePath(null);
				}
				return;
			}
			try {
				const result = await window.electronAPI.getCursorTelemetry(videoSourcePath);
				if (!mounted) return;
				setCursorTelemetry(result.success ? result.samples : []);
				setCursorTelemetrySourcePath(videoSourcePath);
				if (!result.success || result.samples.length === 0) scheduleRetry();
			} catch (error) {
				console.warn("Unable to load cursor telemetry:", error);
				if (!mounted) return;
				setCursorTelemetry([]);
				setCursorTelemetrySourcePath(videoSourcePath);
				scheduleRetry();
			}
		}

		if (pendingRetryTimeoutRef.current !== null) {
			window.clearTimeout(pendingRetryTimeoutRef.current);
			pendingRetryTimeoutRef.current = null;
		}
		void load();
		return () => {
			mounted = false;
			if (pendingRetryTimeoutRef.current !== null) {
				window.clearTimeout(pendingRetryTimeoutRef.current);
				pendingRetryTimeoutRef.current = null;
			}
		};
	}, [videoPath, videoSourcePath, setCursorTelemetry, setCursorTelemetrySourcePath, freshZoom]);

	const normalized = useMemo(() => {
		if (timeline.cursorTelemetry.length === 0) return [] as CursorTelemetryPoint[];
		const totalMs = Math.max(0, Math.round(duration * 1000));
		return normalizeCursorTelemetry(
			timeline.cursorTelemetry,
			totalMs > 0 ? totalMs : Number.MAX_SAFE_INTEGER,
		);
	}, [timeline.cursorTelemetry, duration]);
	const displayedWindow = useMemo(
		() =>
			getDisplayedTimelineWindowMs(
				Math.max(0, Math.round(duration * 1000)),
				timeline.edit.trimRegions,
			),
		[duration, timeline.edit.trimRegions],
	);
	const { clipRegions } = timeline.edit;
	const effective = useMemo(() => {
		// Looping already moves the cursor back at the end, so the end freeze only applies without it.
		if (!loopCursor) {
			const freezeRanges = getCursorFreezeSourceRanges({
				seconds: cursorFreezeAtEndSeconds,
				clipRegions,
				sourceEndMs: displayedWindow.endMs,
			});
			return freezeCursorTelemetryInRanges(normalized, freezeRanges);
		}
		if (normalized.length < 2 || displayedWindow.endMs <= displayedWindow.startMs) {
			return normalized;
		}
		return buildLoopedCursorTelemetry(
			normalized,
			displayedWindow.endMs,
			displayedWindow.startMs,
		);
	}, [loopCursor, cursorFreezeAtEndSeconds, clipRegions, normalized, displayedWindow]);

	return useMemo(
		() => ({ normalizedCursorTelemetry: normalized, effectiveCursorTelemetry: effective }),
		[normalized, effective],
	);
}
