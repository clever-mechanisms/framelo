import { type Dispatch, type SetStateAction, useCallback, useEffect } from "react";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import type { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";

interface UseFreshRecordingAutoZoomParams {
	videoPath: string | null;
	loading: boolean;
	isPreviewReady: boolean;
	duration: number;
	cursorTelemetryCount: number;
	normalizedCursorTelemetry: CursorTelemetryPoint[];
	zoomRegions: ZoomRegion[];
	setAutoSuggestZoomsTrigger: Dispatch<SetStateAction<number>>;
	freshZoom: FreshRecordingAutoZoom;
}

export function useFreshRecordingAutoZoom({
	videoPath,
	loading,
	isPreviewReady,
	duration,
	cursorTelemetryCount,
	normalizedCursorTelemetry,
	zoomRegions,
	setAutoSuggestZoomsTrigger,
	freshZoom,
}: UseFreshRecordingAutoZoomParams) {
	const handleAutoSuggestZoomsConsumed = useCallback(() => {
		setAutoSuggestZoomsTrigger(0);
	}, [setAutoSuggestZoomsTrigger]);

	useEffect(() => {
		if (
			!videoPath ||
			loading ||
			!isPreviewReady ||
			duration <= 0 ||
			zoomRegions.length > 0 ||
			normalizedCursorTelemetry.length < 2
		) {
			freshZoom.cancel();
			return;
		}
		freshZoom.schedule(videoPath, cursorTelemetryCount, () =>
			setAutoSuggestZoomsTrigger((value) => value + 1),
		);
	}, [
		videoPath,
		loading,
		isPreviewReady,
		duration,
		cursorTelemetryCount,
		normalizedCursorTelemetry,
		zoomRegions,
		freshZoom,
		setAutoSuggestZoomsTrigger,
	]);

	return { handleAutoSuggestZoomsConsumed };
}
