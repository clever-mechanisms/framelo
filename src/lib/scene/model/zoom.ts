export type ZoomDepth = 1 | 2 | 3 | 4 | 5 | 6;

export interface ZoomFocus {
	cx: number; // normalized horizontal center (0-1)
	cy: number; // normalized vertical center (0-1)
}

export type ZoomMode = "auto" | "manual";

export const MIN_ZOOM_SCALE = 1.1;
export const MAX_ZOOM_SCALE = 5;
export const ZOOM_SCALE_STEP = 0.05;
export type AutoZoomPreset = "subtle" | "balanced" | "dynamic";
export type ZoomSource = "manual" | "auto";
export type ZoomVisualOutcome =
	| "none"
	| "localNearClick"
	| "localRemoteResult"
	| "fullScreenTransition";

export interface ZoomTargetRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface ZoomRegion {
	scale?: number;
	source?: ZoomSource;
	visualOutcome?: ZoomVisualOutcome;
	targetRect?: ZoomTargetRect;
	id: string;
	startMs: number;
	endMs: number;
	depth: ZoomDepth;
	focus: ZoomFocus;
	mode?: ZoomMode;
}

export const DEFAULT_ZOOM_SMOOTHNESS = 0.5;
export const DEFAULT_ZOOM_MOTION_BLUR = 0.35;
export interface ZoomMotionBlurTuning {
	panVelocityThreshold: number;
	zoomVelocityThreshold: number;
	maxDirectionalBlurPx: number;
	maxRadialBlurStrength: number;
	panResponsePerSecond: number;
	zoomResponsePerSecond: number;
	zoomSafeZoneRadiusPx: number;
}

export const DEFAULT_ZOOM_MOTION_BLUR_TUNING: ZoomMotionBlurTuning = {
	panVelocityThreshold: 0,
	zoomVelocityThreshold: 0,
	maxDirectionalBlurPx: 41.8,
	maxRadialBlurStrength: 1,
	panResponsePerSecond: 11,
	zoomResponsePerSecond: 9,
	zoomSafeZoneRadiusPx: 6,
};
export const DEFAULT_ZOOM_IN_DURATION_MS = 1522.575;
export const DEFAULT_ZOOM_OUT_DURATION_MS = 1015.05;

export const ZOOM_DEPTH_SCALES: Record<ZoomDepth, number> = {
	1: 1.25,
	2: 1.5,
	3: 1.8,
	4: 2.2,
	5: 3.5,
	6: 5,
};

export const DEFAULT_ZOOM_DEPTH: ZoomDepth = 3;

export function clampFocusToDepth(focus: ZoomFocus, _depth: ZoomDepth): ZoomFocus {
	return {
		cx: clampOrMidpoint(focus.cx, 0, 1),
		cy: clampOrMidpoint(focus.cy, 0, 1),
	};
}

/** `value` clamped to `[min, max]`; NaN becomes the midpoint (the shared `clamp` passes NaN through). */
function clampOrMidpoint(value: number, min: number, max: number) {
	if (Number.isNaN(value)) return (min + max) / 2;
	return Math.min(max, Math.max(min, value));
}

export function clampZoomScale(scale: number): number {
	return Number.isFinite(scale)
		? Math.min(MAX_ZOOM_SCALE, Math.max(MIN_ZOOM_SCALE, scale))
		: ZOOM_DEPTH_SCALES[DEFAULT_ZOOM_DEPTH];
}

export function resolveZoomScale({ depth, scale }: Pick<ZoomRegion, "depth" | "scale">): number {
	return typeof scale === "number" && Number.isFinite(scale) && scale > 1
		? clampZoomScale(scale)
		: (ZOOM_DEPTH_SCALES[depth] ?? 1);
}

export const ZOOM_DEPTHS = [1, 2, 3, 4, 5, 6] as const;

export function nearestZoomDepth(scale: number): ZoomDepth {
	const target = clampZoomScale(scale);
	return ZOOM_DEPTHS.reduce<ZoomDepth>(
		(best, depth) =>
			Math.abs(ZOOM_DEPTH_SCALES[depth] - target) < Math.abs(ZOOM_DEPTH_SCALES[best] - target)
				? depth
				: best,
		1,
	);
}

export function formatZoomScaleLabel(scale: number): string {
	return `${Number(scale.toFixed(2))}×`;
}
