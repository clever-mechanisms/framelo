import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import type { CameraMotionSettings } from "./cameraSettings";
import { type CursorFollowCameraState, createCursorFollowCameraState } from "./cursorFollowCamera";
import type { getFrameMotionSample } from "./frameMotionSample";
import type { SceneCameraMotion, SceneCameraMotionSample, SceneCameraPose } from "./sceneCamera";
import { resolveSceneZoomTarget, type SceneZoomTarget } from "./sceneMotion";
import { ZoomTimeline, type ZoomTimelineSettings } from "./zoomTimeline";
import type { ZoomTimelineFrame } from "./zoomTimelineMotion";

// The zoom camera policy. A project uses either the timeline camera (a pure function of
// timeline time) or the legacy spring camera (stepped once per composed frame); the preview
// and the export pick theirs with `createCameraDriver` and drive the shared SceneCompositor
// through it, so neither branches on the engine.

/** The camera the drivers move: SceneCompositor's camera container and zoom blur. */
export interface CameraRig {
	/** The pose that frames `target` exactly on the current layout (no springs). */
	getTargetPose(target: SceneZoomTarget): SceneCameraPose;
	stepSpringCamera(target: SceneZoomTarget, motion: SceneCameraMotion, deltaMs: number): void;
	applySpringCamera(
		isPlaying: boolean,
		frameTimeMs: number,
		motionSample?: SceneCameraMotionSample | null,
	): SceneCameraPose;
	applyTimelineCamera(timeline: ZoomTimeline, timeMs: number): ZoomTimelineFrame;
}

type FrameMotionSample = ReturnType<typeof getFrameMotionSample>;

/**
 * One composed frame as the caller's clock sees it. Callers keep one object and rewrite its
 * fields every frame (the export frame loop allocates nothing for the camera).
 */
export interface CameraFrame {
	/** Timeline time the camera is posed for (ms). */
	timeMs: number;
	/** Cursor (source) time the cursor follow reads (ms). */
	cursorTimeMs: number;
	/** Time since the frame the spring camera last moved for (ms). */
	deltaMs: number;
	/** How the spring camera moves this frame. */
	motion: SceneCameraMotion;
	isPlaying: boolean;
	/** The spring camera's inputs, read every frame (the preview edits them live). */
	camera: CameraMotionSettings;
	zoomRegions: ZoomRegion[];
	cursorTelemetry: CursorTelemetryPoint[] | undefined;
	/** The cursor follow state the spring target advances (the caller owns its resets). */
	cursorFollow: CursorFollowCameraState;
	/**
	 * A paused snap frame samples its zoom blur from this media interval (null: no blur) and
	 * resolves its target without the follow state. Undefined on live frames.
	 */
	frozenFrame: FrameMotionSample | null | undefined;
}

/** Moves the camera for composed frames under one zoom engine. */
export interface CameraDriver {
	/** Moves the camera to the frame's time without showing it (stateless drivers do nothing). */
	advance(rig: CameraRig, frame: CameraFrame): void;
	/** Shows the camera for the frame (after `advance`) and returns the applied pose. */
	apply(rig: CameraRig, frame: CameraFrame): SceneCameraPose;
}

/** The zoom target at a media time (cursor follow reads and advances `cursorFollow`). */
function resolveTarget(
	frame: CameraFrame,
	timeMs: number,
	cursorTimeMs: number,
	cursorFollow: CursorFollowCameraState,
): SceneZoomTarget {
	const { camera } = frame;
	return resolveSceneZoomTarget({
		zoomRegions: frame.zoomRegions,
		timeMs,
		cursorTimeMs,
		connectZooms: camera.connectZooms,
		zoomInDurationMs: camera.zoomInDurationMs,
		zoomOutDurationMs: camera.zoomOutDurationMs,
		zoomClassicMode: camera.classicMode,
		cursorTelemetry: frame.cursorTelemetry,
		cursorFollowCamera: cursorFollow,
	});
}

/**
 * The timeline engine: the camera and its blur are a pure function of timeline time, so
 * `advance` has nothing to do.
 */
export class TimelineCameraDriver implements CameraDriver {
	constructor(private readonly timeline: ZoomTimeline) {}

	advance(): void {
		// Stateless: `apply` samples the timeline directly.
	}

	apply(rig: CameraRig, frame: CameraFrame): SceneCameraPose {
		return rig.applyTimelineCamera(this.timeline, frame.timeMs);
	}
}

/**
 * The legacy engine: springs move the camera toward the zoom target in media time, once per
 * composed frame, so the preview and the export draw the same path. Its state lives in the
 * rig's springs and the frame's cursor follow state.
 */
export class SpringCameraDriver implements CameraDriver {
	advance(rig: CameraRig, frame: CameraFrame): void {
		const cursorFollow =
			frame.frozenFrame === undefined ? frame.cursorFollow : createCursorFollowCameraState();
		rig.stepSpringCamera(
			resolveTarget(frame, frame.timeMs, frame.cursorTimeMs, cursorFollow),
			frame.motion,
			frame.deltaMs,
		);
	}

	apply(rig: CameraRig, frame: CameraFrame): SceneCameraPose {
		return rig.applySpringCamera(
			frame.isPlaying,
			frame.timeMs,
			getFrozenMotionSample(rig, frame),
		);
	}
}

/**
 * The zoom blur sample of a frozen frame: the pose at the previous frame time and the time
 * step, or null without one. Live frames return undefined (the blur follows the springs).
 */
function getFrozenMotionSample(
	rig: CameraRig,
	frame: CameraFrame,
): SceneCameraMotionSample | null | undefined {
	const frozenFrame = frame.frozenFrame;
	if (frozenFrame === undefined) return undefined;
	if (frozenFrame === null) return null;
	const previousTarget = resolveTarget(
		frame,
		frozenFrame.previousTimeMs,
		frozenFrame.previousSourceTimeMs,
		createCursorFollowCameraState(),
	);
	return {
		previousTransform: rig.getTargetPose(previousTarget),
		deltaMs: frozenFrame.deltaMs,
	};
}

/** The project's camera: the timeline engine when its settings ask for it, else the springs. */
export function createCameraDriver(settings: ZoomTimelineSettings): CameraDriver {
	return settings.zoomEngine === "timeline"
		? new TimelineCameraDriver(new ZoomTimeline(settings))
		: new SpringCameraDriver();
}
