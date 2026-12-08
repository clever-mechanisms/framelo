import { DEFAULT_FOCUS } from "@/lib/scene/camera/constants";
import {
	createSpringState,
	getZoomSpringConfig,
	resetSpringState,
	type SpringConfig,
	stepSpringValue,
} from "@/lib/scene/camera/motionSmoothing";
import type { SceneZoomTarget } from "@/lib/scene/camera/sceneMotion";
import type { ZoomCameraState } from "@/lib/scene/camera/zoomTimelineMotion";
import { computeZoomTransform } from "@/lib/scene/camera/zoomTransform";
import type { CameraMotionSettings } from "./cameraSettings";

/**
 * The spring (legacy engine) zoom camera, shared by the preview and the export renderer.
 * Both advance it from media time, once per composed frame, so they draw the same path.
 * The timeline engine is stateless and does not use it (see zoomTimelineMotion).
 */

export type SceneCameraState = ZoomCameraState;

/** A camera pose: the scale and translation applied to the camera container. */
export interface SceneCameraPose {
	scale: number;
	x: number;
	y: number;
}

/** How one composed frame moves the camera: spring toward the target, jump to it, or hold. */
export type SceneCameraMotion = "spring" | "snap" | "hold";

/** A frame step for the camera's motion blur: the pose `deltaMs` before this frame. */
export interface SceneCameraMotionSample {
	previousTransform: SceneCameraPose;
	deltaMs: number;
}

export function createSceneCameraState(): SceneCameraState {
	return {
		scale: 1,
		appliedScale: 1,
		focusX: DEFAULT_FOCUS.cx,
		focusY: DEFAULT_FOCUS.cy,
		progress: 0,
		x: 0,
		y: 0,
	};
}

/** Records the target in `state` and returns the pose that frames it exactly. */
export function projectSceneCameraTarget(
	state: SceneCameraState,
	target: SceneZoomTarget,
	stageSize: { width: number; height: number },
	baseMask: { x: number; y: number; width: number; height: number },
): SceneCameraPose {
	state.scale = target.scale;
	state.focusX = target.focus.cx;
	state.focusY = target.focus.cy;
	state.progress = target.progress;

	return computeZoomTransform({
		stageSize,
		baseMask,
		zoomScale: state.scale,
		zoomProgress: state.progress,
		focusX: state.focusX,
		focusY: state.focusY,
	});
}

/** The scale and translation springs of one renderer's camera. */
export class SceneCameraSprings {
	private readonly scale = createSpringState(1);
	private readonly x = createSpringState(0);
	private readonly y = createSpringState(0);
	private config: SpringConfig | null = null;
	private configSmoothness = Number.NaN;
	private configStiffness = Number.NaN;
	private configDamping = Number.NaN;
	private configMass = Number.NaN;

	/**
	 * Moves the applied pose in `state` toward `target` for a frame `deltaMs` after the last
	 * one. "hold" keeps the applied pose (the media time went backwards).
	 */
	step(
		state: SceneCameraState,
		target: SceneCameraPose,
		motion: SceneCameraMotion,
		deltaMs: number,
		camera: CameraMotionSettings,
	): void {
		if (motion === "spring") {
			const config = this.getConfig(camera);
			state.appliedScale = stepSpringValue(this.scale, target.scale, deltaMs, config);
			state.x = stepSpringValue(this.x, target.x, deltaMs, config);
			state.y = stepSpringValue(this.y, target.y, deltaMs, config);
		} else if (motion === "snap") {
			state.appliedScale = target.scale;
			state.x = target.x;
			state.y = target.y;
			resetSpringState(this.scale, state.appliedScale);
			resetSpringState(this.x, state.x);
			resetSpringState(this.y, state.y);
		}
	}

	/** The spring config, rebuilt only when the camera smoothness or tuning changes. */
	private getConfig(camera: CameraMotionSettings): SpringConfig {
		if (
			this.config === null ||
			this.configSmoothness !== camera.smoothness ||
			this.configStiffness !== camera.springStiffnessMultiplier ||
			this.configDamping !== camera.springDampingMultiplier ||
			this.configMass !== camera.springMassMultiplier
		) {
			this.configSmoothness = camera.smoothness;
			this.configStiffness = camera.springStiffnessMultiplier;
			this.configDamping = camera.springDampingMultiplier;
			this.configMass = camera.springMassMultiplier;
			this.config = getZoomSpringConfig(camera.smoothness, {
				stiffnessMultiplier: camera.springStiffnessMultiplier,
				dampingMultiplier: camera.springDampingMultiplier,
				massMultiplier: camera.springMassMultiplier,
			});
		}
		return this.config;
	}
}
