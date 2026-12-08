import type { ExportProgress } from "@/lib/exporter";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { type SceneSettings, withCursorVisibility } from "@/lib/scene/sceneSettings";

type BuildExportRenderOptionsInput = {
	settings: SceneSettings;
	/** The webcam URL from `resolveWebcamVideoUrl`, as the preview shows it (null for none). */
	webcamVideoUrl: string | null;
	timeline: RenderTimeline;
	effectiveShowCursor: boolean;
	previewWidth: number;
	previewHeight: number;
	/** The editor's shadow, or the launch override. */
	effectiveShadowIntensity: number;
	onProgress: (progress: ExportProgress) => void;
};

/**
 * The scene the export renders: the editor's settings with this session's cursor visibility
 * and the effective shadow. The same object when neither differs.
 */
function getExportSceneSettings(
	settings: SceneSettings,
	effectiveShowCursor: boolean,
	effectiveShadowIntensity: number,
): SceneSettings {
	const withCursor = withCursorVisibility(settings, effectiveShowCursor);
	return Object.is(withCursor.frame.shadowIntensity, effectiveShadowIntensity)
		? withCursor
		: {
				...withCursor,
				frame: { ...withCursor.frame, shadowIntensity: effectiveShadowIntensity },
			};
}

export function buildExportRenderOptions({
	settings,
	webcamVideoUrl,
	timeline,
	effectiveShowCursor,
	previewWidth,
	previewHeight,
	effectiveShadowIntensity,
	onProgress,
}: BuildExportRenderOptionsInput) {
	return {
		settings: getExportSceneSettings(settings, effectiveShowCursor, effectiveShadowIntensity),
		timeline,
		webcamUrl: webcamVideoUrl,
		previewWidth,
		previewHeight,
		onProgress,
	};
}
