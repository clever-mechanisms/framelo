import { type CameraDriver, createCameraDriver } from "@/lib/scene/camera/cameraDriver";
import type { ZoomTimelineSettings } from "@/lib/scene/camera/zoomTimeline";
import type { FrameTimeline } from "@/lib/scene/editTimeline";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { getZoomTimelineSettings, type SceneSettings } from "@/lib/scene/sceneSettings";

const NO_ZOOMS: ZoomRegion[] = [];

/**
 * The zoom camera's inputs for the preview. Every empty list counts alike, so a new empty
 * list never rebuilds (and re-precomputes) the timeline.
 */
function getPreviewZoomTimelineSettings(
	settings: SceneSettings,
	timeline: FrameTimeline,
): ZoomTimelineSettings {
	const { zoomRegions, cursorTelemetry, clipRegions } = timeline;
	return getZoomTimelineSettings(settings, {
		zoomRegions: zoomRegions.length > 0 ? zoomRegions : NO_ZOOMS,
		cursorTelemetry: cursorTelemetry.length > 0 ? cursorTelemetry : undefined,
		clipRegions: clipRegions.length > 0 ? clipRegions : undefined,
	});
}

/** Field by field, by reference: the lists keep their identity between unrelated edits. */
function isSameZoomTimelineSettings(a: ZoomTimelineSettings, b: ZoomTimelineSettings): boolean {
	for (const key in b) {
		const field = key as keyof ZoomTimelineSettings;
		if (a[field] !== b[field]) return false;
	}
	return true;
}

/**
 * The preview's camera (the zoom timeline, or the legacy springs; see cameraDriver), rebuilt
 * only when one of its inputs changes.
 */
export class PreviewCameraDriver {
	/** The driver the ticker moves the camera with. */
	current: CameraDriver = createCameraDriver({ zoomRegions: NO_ZOOMS });
	private settings: ZoomTimelineSettings | null = null;

	/** Rebuilds the driver when an input changed; returns whether it did. */
	update(settings: SceneSettings, timeline: FrameTimeline): boolean {
		const next = getPreviewZoomTimelineSettings(settings, timeline);
		if (this.settings !== null && isSameZoomTimelineSettings(this.settings, next)) return false;
		this.settings = next;
		this.current = createCameraDriver(next);
		return true;
	}
}
