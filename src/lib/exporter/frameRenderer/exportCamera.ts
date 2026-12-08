import {
	type CameraDriver,
	type CameraFrame,
	createCameraDriver,
} from "@/lib/scene/camera/cameraDriver";
import { createCursorFollowCameraState } from "@/lib/scene/camera/cursorFollowCamera";
import type { SceneCompositor } from "@/lib/scene/compositor/SceneCompositor";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { getZoomTimelineSettings, type SceneSettings } from "@/lib/scene/sceneSettings";

/** The camera's timeline; its clips map timeline time to cursor (source) time. */
type CameraTimeline = Pick<RenderTimeline, "zoomRegions" | "cursorTelemetry" | "clipRegions">;

/**
 * The export's camera clock: drives the project's camera (see cameraDriver) in content time,
 * so a spring camera moves at the video's pace whatever the render speed.
 */
export class ExportCamera {
	private readonly driver: CameraDriver;
	/** Rewritten for every frame (no allocation in the frame loop). */
	private readonly frame: CameraFrame;
	private lastContentTimeMs: number | null = null;

	constructor(settings: SceneSettings, timeline: CameraTimeline) {
		this.driver = createCameraDriver(
			getZoomTimelineSettings(settings, {
				zoomRegions: timeline.zoomRegions,
				cursorTelemetry: timeline.cursorTelemetry,
				clipRegions: timeline.clipRegions,
			}),
		);
		const { camera } = settings;
		this.frame = {
			timeMs: 0,
			cursorTimeMs: 0,
			deltaMs: 0,
			motion: camera.classicMode ? "snap" : "spring",
			isPlaying: true,
			camera,
			zoomRegions: timeline.zoomRegions,
			cursorTelemetry: timeline.cursorTelemetry,
			cursorFollow: createCursorFollowCameraState(),
			frozenFrame: undefined,
		};
	}

	/** Moves the camera to this media time (nothing before the first layout). */
	advance(compositor: SceneCompositor, timeMs: number, cursorTimeMs = timeMs): void {
		if (!compositor.isLaidOut) {
			return;
		}
		const frame = this.frame;
		frame.deltaMs =
			this.lastContentTimeMs === null ? 1000 / 60 : timeMs - this.lastContentTimeMs;
		this.lastContentTimeMs = timeMs;
		frame.timeMs = timeMs;
		frame.cursorTimeMs = cursorTimeMs;
		this.driver.advance(compositor, frame);
	}

	/** Poses the compositor's camera for `timeMs`. */
	apply(compositor: SceneCompositor, timeMs: number): void {
		this.frame.timeMs = timeMs;
		this.driver.apply(compositor, this.frame);
	}
}
