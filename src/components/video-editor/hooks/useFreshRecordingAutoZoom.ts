import {
	type Dispatch,
	type SetStateAction,
	useCallback,
	useEffect,
	useSyncExternalStore,
} from "react";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { isExplicitClick } from "../autoZoom/interactionExtraction";
import type { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";

interface UseFreshRecordingAutoZoomParams {
	videoPath: string | null;
	loading: boolean;
	isPreviewReady: boolean;
	duration: number;
	cursorTelemetryCount: number;
	keystrokeCount?: number;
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
	keystrokeCount: providedKeystrokeCount,
	normalizedCursorTelemetry,
	zoomRegions,
	setAutoSuggestZoomsTrigger,
	freshZoom,
}: UseFreshRecordingAutoZoomParams) {
	const readKeyCount = () => providedKeystrokeCount ?? freshZoom.keystrokeCountFor(videoPath);
	const keystrokeCount = useSyncExternalStore(
		freshZoom.subscribeKeystrokes,
		readKeyCount,
		readKeyCount,
	);
	useEffect(() => () => freshZoom.cancel(), [freshZoom]);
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
			(normalizedCursorTelemetry.length < 2 &&
				!normalizedCursorTelemetry.some(isExplicitClick) &&
				keystrokeCount === 0)
		) {
			freshZoom.cancel();
			return;
		}
		freshZoom.schedule(videoPath, cursorTelemetryCount + keystrokeCount, () =>
			setAutoSuggestZoomsTrigger((value) => value + 1),
		);
	}, [
		videoPath,
		loading,
		isPreviewReady,
		duration,
		keystrokeCount,
		cursorTelemetryCount,
		normalizedCursorTelemetry,
		zoomRegions,
		freshZoom,
		setAutoSuggestZoomsTrigger,
	]);

	return { handleAutoSuggestZoomsConsumed };
}
