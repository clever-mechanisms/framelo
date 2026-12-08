import { useMemo } from "react";
import type { KeystrokeOverlayData } from "@/lib/keystrokeOverlay";
import type { EditTimeline, RenderTimeline } from "@/lib/scene/editTimeline";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { SpeedRegion } from "@/lib/scene/model/speed";

/**
 * The edit as the preview, the export and the thumbnail draw it. A new object only when one of
 * its parts changes; each part keeps the identity it has in the edit or its projection.
 */
export function useRenderTimeline(
	edit: EditTimeline,
	effectiveSpeedRegions: SpeedRegion[],
	effectiveCursorTelemetry: CursorTelemetryPoint[],
	keystrokeOverlay: KeystrokeOverlayData | null,
): RenderTimeline {
	const {
		clipRegions,
		trimRegions,
		zoomRegions,
		annotationRegions,
		audioRegions,
		autoCaptions,
		autoCaptionSettings,
	} = edit;
	return useMemo(
		() => ({
			clipRegions,
			trimRegions,
			zoomRegions,
			annotationRegions,
			audioRegions,
			autoCaptions,
			autoCaptionSettings,
			speedRegions: effectiveSpeedRegions,
			cursorTelemetry: effectiveCursorTelemetry,
			keystrokeOverlay,
		}),
		[
			clipRegions,
			trimRegions,
			zoomRegions,
			annotationRegions,
			audioRegions,
			autoCaptions,
			autoCaptionSettings,
			effectiveSpeedRegions,
			effectiveCursorTelemetry,
			keystrokeOverlay,
		],
	);
}
