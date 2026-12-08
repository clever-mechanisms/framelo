import type { Container } from "pixi.js";
import type { MotionBlurFilter } from "pixi-filters/motion-blur";
import type { ZoomMotionBlurTuning } from "@/lib/scene/model/zoom";
import type { ZoomBlurFilter } from "../frame/zoomBlurFilter";
import {
	type AppliedTransform,
	applyCameraStepBlur,
	clearCameraStepBlur,
	resetCameraBlurFilters,
	resolveMotionBlurTuning,
} from "./cameraMotionBlur";

export interface MotionBlurState {
	lastFrameTimeMs: number;
	prevCamX: number;
	prevCamY: number;
	prevCamScale: number;
	initialized: boolean;
}

export function createMotionBlurState(): MotionBlurState {
	return {
		lastFrameTimeMs: 0,
		prevCamX: 0,
		prevCamY: 0,
		prevCamScale: 1,
		initialized: false,
	};
}

interface TransformParams {
	cameraContainer: Container;
	zoomBlurFilter?: ZoomBlurFilter | null;
	motionBlurFilter?: MotionBlurFilter | null;
	stageSize: { width: number; height: number };
	baseMask: { x: number; y: number; width: number; height: number };
	zoomScale: number;
	zoomProgress?: number;
	focusX: number;
	focusY: number;
	isPlaying: boolean;
	motionBlurAmount?: number;
	motionBlurTuning?: ZoomMotionBlurTuning;
	transformOverride?: AppliedTransform;
	motionBlurState?: MotionBlurState;
	frameTimeMs?: number;
	motionSample?: { previousTransform: AppliedTransform; deltaMs: number } | null;
}

interface ZoomTransformGeometry {
	stageSize: { width: number; height: number };
	baseMask: { x: number; y: number; width: number; height: number };
	zoomScale: number;
	zoomProgress?: number;
	focusX: number;
	focusY: number;
}

function resetMotionEffects(
	zoomBlurFilter?: ZoomBlurFilter | null,
	motionBlurFilter?: MotionBlurFilter | null,
	motionBlurState?: MotionBlurState,
) {
	resetCameraBlurFilters(zoomBlurFilter, motionBlurFilter);

	if (motionBlurState) {
		motionBlurState.lastFrameTimeMs = 0;
		motionBlurState.prevCamX = 0;
		motionBlurState.prevCamY = 0;
		motionBlurState.prevCamScale = 1;
		motionBlurState.initialized = false;
	}
}

function rememberCameraPose(motionBlurState: MotionBlurState, transform: AppliedTransform) {
	motionBlurState.prevCamX = transform.x;
	motionBlurState.prevCamY = transform.y;
	motionBlurState.prevCamScale = transform.scale;
}

export function computeZoomTransform({
	stageSize,
	baseMask,
	zoomScale,
	zoomProgress = 1,
	focusX,
	focusY,
}: ZoomTransformGeometry): AppliedTransform {
	if (
		stageSize.width <= 0 ||
		stageSize.height <= 0 ||
		baseMask.width <= 0 ||
		baseMask.height <= 0
	) {
		return { scale: 1, x: 0, y: 0 };
	}

	const progress = Math.min(1, Math.max(0, zoomProgress));
	const focusStagePxX = baseMask.x + focusX * baseMask.width;
	const focusStagePxY = baseMask.y + focusY * baseMask.height;
	const stageCenterX = stageSize.width / 2;
	const stageCenterY = stageSize.height / 2;
	const scale = 1 + (zoomScale - 1) * progress;
	const finalX = stageCenterX - focusStagePxX * zoomScale;
	const finalY = stageCenterY - focusStagePxY * zoomScale;

	return {
		scale,
		x: finalX * progress,
		y: finalY * progress,
	};
}

/** Blur from a sampled previous pose (export and frozen preview frames). */
function blurSampledCameraStep(
	params: TransformParams,
	transform: AppliedTransform,
	motionBlurFilter: MotionBlurFilter,
	motionSample: NonNullable<TransformParams["motionSample"]>,
	motionBlurAmount: number,
) {
	const { stageSize, baseMask, zoomBlurFilter, motionBlurState, frameTimeMs } = params;
	applyCameraStepBlur({
		previous: motionSample.previousTransform,
		current: transform,
		stageSize,
		baseMask,
		motionBlurAmount,
		motionBlurTuning: resolveMotionBlurTuning(params.motionBlurTuning),
		deltaSeconds: motionSample.deltaMs / 1000,
		motionBlurFilter,
		zoomBlurFilter,
	});
	if (motionBlurState) {
		rememberCameraPose(motionBlurState, transform);
		motionBlurState.lastFrameTimeMs = frameTimeMs ?? performance.now();
		motionBlurState.initialized = true;
	}
}

/** Blur from the pose of the previous played frame, timed by the frame clock. */
function blurLiveCameraStep(
	params: TransformParams,
	transform: AppliedTransform,
	motionBlurFilter: MotionBlurFilter,
	motionBlurState: MotionBlurState,
	motionBlurAmount: number,
) {
	const { stageSize, baseMask, zoomBlurFilter } = params;
	const now = params.frameTimeMs ?? performance.now();

	if (!motionBlurState.initialized) {
		rememberCameraPose(motionBlurState, transform);
		motionBlurState.lastFrameTimeMs = now;
		motionBlurState.initialized = true;
		clearCameraStepBlur(motionBlurFilter, zoomBlurFilter);
		return;
	}

	const dtMs = Math.min(80, Math.max(1, now - motionBlurState.lastFrameTimeMs));
	motionBlurState.lastFrameTimeMs = now;
	const previousTransform = {
		scale: motionBlurState.prevCamScale,
		x: motionBlurState.prevCamX,
		y: motionBlurState.prevCamY,
	};
	rememberCameraPose(motionBlurState, transform);
	applyCameraStepBlur({
		previous: previousTransform,
		current: transform,
		stageSize,
		baseMask,
		motionBlurAmount,
		motionBlurTuning: resolveMotionBlurTuning(params.motionBlurTuning),
		deltaSeconds: dtMs / 1000,
		motionBlurFilter,
		zoomBlurFilter,
	});
}

export function applyZoomTransform(params: TransformParams): AppliedTransform {
	const {
		cameraContainer,
		zoomBlurFilter,
		motionBlurFilter,
		stageSize,
		baseMask,
		isPlaying,
		motionBlurAmount = 0,
		transformOverride,
		motionBlurState,
		motionSample,
	} = params;
	if (
		stageSize.width <= 0 ||
		stageSize.height <= 0 ||
		baseMask.width <= 0 ||
		baseMask.height <= 0
	) {
		cameraContainer.scale.set(1);
		cameraContainer.position.set(0, 0);
		resetMotionEffects(zoomBlurFilter, motionBlurFilter, motionBlurState);
		return { scale: 1, x: 0, y: 0 };
	}

	const transform = transformOverride ?? computeZoomTransform(params);

	// Apply position & scale to camera container
	cameraContainer.scale.set(transform.scale);
	cameraContainer.position.set(transform.x, transform.y);

	const blurs = motionBlurFilter && motionBlurAmount > 0;
	if (blurs && motionSample && motionSample.deltaMs > 0) {
		blurSampledCameraStep(params, transform, motionBlurFilter, motionSample, motionBlurAmount);
	} else if (motionSample === null) {
		resetMotionEffects(zoomBlurFilter, motionBlurFilter, motionBlurState);
	} else if (blurs && motionBlurState && isPlaying) {
		blurLiveCameraStep(params, transform, motionBlurFilter, motionBlurState, motionBlurAmount);
	} else {
		resetMotionEffects(zoomBlurFilter, motionBlurFilter, motionBlurState);
	}

	return {
		scale: transform.scale,
		x: transform.x,
		y: transform.y,
	};
}
