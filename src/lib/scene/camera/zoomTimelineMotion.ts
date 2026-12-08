// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/lib.rs
// (analyze_motion, resolve_motion_descriptor, normalized_motion_amount, zoom_vanishing_point)
// and crates/rendering/src/shaders/composite-video-frame.wgsl (kernel shapes, radial ray cap).
//
// Turns a zoom timeline sample into the camera transform the Pixi renderers apply, and
// derives zoom/pan motion blur from the same timeline sampled one 60 fps frame earlier.
// The blur is stateless, so a scrubbed, played or exported frame at time t is identical.

import type { Container } from "pixi.js";
import type { MotionBlurFilter } from "pixi-filters/motion-blur";
import { DEFAULT_ZOOM_MOTION_BLUR, type ZoomFocus } from "@/lib/scene/model/zoom";
import type { ZoomBlurFilter } from "../frame/zoomBlurFilter";
import {
	clampUnitOrCenter,
	travelCenterToFocus,
	type ZoomTimeline,
	type ZoomTimelineSample,
} from "./zoomTimeline";

/**
 * Cap measures velocity against the previous output frame and scales the amount by
 * fps / 60. Framelo always looks back one 60 fps frame instead, which is the same smear
 * length at any frame rate and keeps preview and export frames identical.
 */
export const ZOOM_TIMELINE_BLUR_WINDOW_MS = 1000 / 60;
/** Skip blur when the per-frame delta is under ~1 px; a sub-pixel kernel is the identity. */
const MOTION_ACTIVATION_PX = 1;
/** Ceiling on the directional smear, in card UV. */
const MOTION_VECTOR_CAP = 0.15;
/** Ceiling on the radial zoom blur strength. */
const MAX_ZOOM_BLUR_AMOUNT = 0.5;
/**
 * The activation and dominance tests run in pixels of a 1920-wide stage, so the small
 * preview stage and a 4K export make the same decisions for the same frame.
 */
const MOTION_REFERENCE_WIDTH_PX = 1920;
/** Cap's directional kernel: 21 taps spanning [0, +v]. */
const DIRECTIONAL_KERNEL_TAPS = 21;

export interface StageRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface CameraTransform {
	scale: number;
	x: number;
	y: number;
}

export type ZoomTimelineBlur =
	| { mode: "none" }
	/** Directional smear; `velocity` in stage px. */
	| { mode: "move"; velocity: { x: number; y: number } }
	/**
	 * Radial blur toward `center` (stage px). `cardSize` (stage px) is the zoomed card the
	 * rays are capped against (Cap's MAX_ZOOM_RAY_UV, see zoomBlurFilter).
	 */
	| {
			mode: "zoom";
			center: { x: number; y: number };
			strength: number;
			cardSize: { width: number; height: number };
	  };

const NO_BLUR: ZoomTimelineBlur = { mode: "none" };

/** Framelo's 0-2 zoom motion blur onto Cap's 0-1 amount: the default (on) is Cap's 1.0. */
export function normalizeZoomTimelineBlurAmount(zoomMotionBlur: number | undefined) {
	if (typeof zoomMotionBlur !== "number" || !Number.isFinite(zoomMotionBlur)) return 0;
	return Math.min(1, Math.max(0, zoomMotionBlur / DEFAULT_ZOOM_MOTION_BLUR));
}

/**
 * Camera transform for a sample. The content point at travel center c stays where it sits
 * unzoomed (Cap's `from_amount_center`), so the viewport always stays inside the recording.
 */
export function zoomTimelineTransform(
	sample: ZoomTimelineSample,
	baseMask: StageRect,
): CameraTransform {
	const scale = Math.max(1, sample.amount);
	const pivotX = baseMask.x + sample.centerX * baseMask.width;
	const pivotY = baseMask.y + sample.centerY * baseMask.height;
	return { scale, x: pivotX * (1 - scale), y: pivotY * (1 - scale) };
}

/** The Framelo focus (content point at the stage center) a sample frames. */
export function zoomTimelineFocus(sample: ZoomTimelineSample): ZoomFocus {
	return {
		cx: travelCenterToFocus(sample.centerX, sample.amount),
		cy: travelCenterToFocus(sample.centerY, sample.amount),
	};
}

interface Bounds {
	startX: number;
	startY: number;
	endX: number;
	endY: number;
}

function cardBounds(transform: CameraTransform, mask: StageRect, unit: number): Bounds {
	return {
		startX: (transform.x + mask.x * transform.scale) * unit,
		startY: (transform.y + mask.y * transform.scale) * unit,
		endX: (transform.x + (mask.x + mask.width) * transform.scale) * unit,
		endY: (transform.y + (mask.y + mask.height) * transform.scale) * unit,
	};
}

const width = (b: Bounds) => b.endX - b.startX;
const height = (b: Bounds) => b.endY - b.startY;
const diagonal = (b: Bounds) => Math.max(Number.EPSILON, Math.hypot(width(b), height(b)));
const centerOf = (b: Bounds) => ({ x: (b.startX + b.endX) / 2, y: (b.startY + b.endY) / 2 });

/**
 * Tolerance (reference px) for edges that coincide in exact arithmetic. A zoom about an
 * edge-snapped center (0 or 1, common for auto zooms) keeps that card edge in place, and
 * float noise that differs between the preview and export stage sizes must not flip the
 * choice of blur origin (previous center vs vanishing point) between them.
 */
const CONTAINS_EPSILON_PX = 1e-3;

function contains(outer: Bounds, inner: Bounds) {
	return (
		outer.startX <= inner.startX + CONTAINS_EPSILON_PX &&
		outer.startY <= inner.startY + CONTAINS_EPSILON_PX &&
		outer.endX + CONTAINS_EPSILON_PX >= inner.endX &&
		outer.endY + CONTAINS_EPSILON_PX >= inner.endY
	);
}

type Point = { x: number; y: number };

/**
 * The zoom's scale origin: the point the card scales about between the two frames, where
 * its corner trajectories meet (Cap's `zoom_vanishing_point`). The camera only scales and
 * translates the card, so this is the fixed point of that map, solved per axis. Cap
 * intersects the corner lines instead, which is ill-conditioned when they are collinear
 * (a zoom about the card center or a corner) and then lands on a resolution-dependent
 * point, so the preview and the export would blur toward different origins.
 */
function zoomVanishingPoint(current: Bounds, previous: Bounds): Point | null {
	const ratioX = width(current) / Math.max(width(previous), Number.EPSILON);
	const ratioY = height(current) / Math.max(height(previous), Number.EPSILON);
	if (Math.abs(1 - ratioX) < 1e-9 || Math.abs(1 - ratioY) < 1e-9) return null;
	return {
		x: (current.startX - previous.startX * ratioX) / (1 - ratioX),
		y: (current.startY - previous.startY * ratioY) / (1 - ratioY),
	};
}

/**
 * Per frame the dominant delta wins: a card size change larger than the center shift is a
 * radial zoom blur toward the scale origin, anything else a directional smear. The amount
 * scales the smear length; there is no crossfade with the sharp frame.
 */
export function resolveZoomTimelineBlur({
	current,
	previous,
	baseMask,
	stageWidth,
	amount,
}: {
	current: CameraTransform;
	previous: CameraTransform;
	baseMask: StageRect;
	stageWidth: number;
	/** Cap amount, 0-1 (see normalizeZoomTimelineBlurAmount). */
	amount: number;
}): ZoomTimelineBlur {
	if (
		Number.isNaN(amount) ||
		amount <= Number.EPSILON ||
		Number.isNaN(stageWidth) ||
		stageWidth <= 0
	) {
		return NO_BLUR;
	}
	const unit = MOTION_REFERENCE_WIDTH_PX / stageWidth;
	const cur = cardBounds(current, baseMask, unit);
	const prev = cardBounds(previous, baseMask, unit);

	const curCenter = centerOf(cur);
	const prevCenter = centerOf(prev);
	const movement = { x: curCenter.x - prevCenter.x, y: curCenter.y - prevCenter.y };
	const spanX = Math.max(width(cur), width(prev), 1);
	const spanY = Math.max(height(cur), height(prev), 1);
	const movementUv = { x: movement.x / spanX, y: movement.y / spanY };
	const movePx = Math.hypot(movement.x, movement.y);
	const sizeDeltaPx = Math.hypot(width(cur) - width(prev), height(cur) - height(prev));

	if (sizeDeltaPx > movePx) {
		if (sizeDeltaPx < MOTION_ACTIVATION_PX) return NO_BLUR;
		// An optical move and its reverse sweep the same fraction of the viewport.
		const currentDiagonal = diagonal(cur);
		const previousDiagonal = diagonal(prev);
		const zoomMagnitude =
			Math.max(currentDiagonal, previousDiagonal) /
				Math.min(currentDiagonal, previousDiagonal) -
			1;
		const strength = Math.min(zoomMagnitude * amount, MAX_ZOOM_BLUR_AMOUNT);
		if (Number.isNaN(strength) || strength <= Number.EPSILON) return NO_BLUR;
		const origin = contains(prev, cur)
			? prevCenter
			: (zoomVanishingPoint(cur, prev) ?? prevCenter);
		const uvX = clampUnitOrCenter(
			(origin.x - cur.startX) / Math.max(width(cur), Number.EPSILON),
		);
		const uvY = clampUnitOrCenter(
			(origin.y - cur.startY) / Math.max(height(cur), Number.EPSILON),
		);
		return {
			mode: "zoom",
			center: {
				x: (cur.startX + uvX * width(cur)) / unit,
				y: (cur.startY + uvY * height(cur)) / unit,
			},
			strength,
			cardSize: { width: width(cur) / unit, height: height(cur) / unit },
		};
	}

	if (movePx < MOTION_ACTIVATION_PX) return NO_BLUR;
	let vectorX = movementUv.x * amount;
	let vectorY = movementUv.y * amount;
	const length = Math.hypot(vectorX, vectorY);
	if (length > MOTION_VECTOR_CAP) {
		vectorX *= MOTION_VECTOR_CAP / length;
		vectorY *= MOTION_VECTOR_CAP / length;
	}
	return {
		mode: "move",
		velocity: { x: (vectorX * width(cur)) / unit, y: (vectorY * height(cur)) / unit },
	};
}

/** Puts a blur descriptor on the shared Pixi filters (the unused one is zeroed). */
export function applyZoomTimelineBlur(
	blur: ZoomTimelineBlur,
	motionBlurFilter: MotionBlurFilter | null | undefined,
	zoomBlurFilter: ZoomBlurFilter | null | undefined,
) {
	if (motionBlurFilter) {
		if (blur.mode === "move") {
			motionBlurFilter.velocity = { x: blur.velocity.x, y: blur.velocity.y };
			motionBlurFilter.kernelSize = DIRECTIONAL_KERNEL_TAPS;
			// Pixi samples v * (i / (k - 1) - offset / |v| - 0.5); this offset puts the
			// k - 1 taps at v / 20 .. v, plus the center tap: Cap's 21-tap box over [0, v].
			motionBlurFilter.offset =
				-(0.5 + 1 / (DIRECTIONAL_KERNEL_TAPS - 1)) *
				Math.hypot(blur.velocity.x, blur.velocity.y);
		} else {
			motionBlurFilter.velocity = { x: 0, y: 0 };
			motionBlurFilter.offset = 0;
		}
	}
	if (zoomBlurFilter) {
		// Cap's radial kernel (13 dithered taps, 4(p - p²) weights) with its ray cap.
		zoomBlurFilter.strength = blur.mode === "zoom" ? blur.strength : 0;
		if (blur.mode === "zoom") {
			zoomBlurFilter.center = { x: blur.center.x, y: blur.center.y };
			zoomBlurFilter.cardSize = blur.cardSize;
		}
	}
}

export interface ZoomTimelineFrame extends CameraTransform {
	sample: ZoomTimelineSample;
	focus: ZoomFocus;
	blur: ZoomTimelineBlur;
}

/** The camera and blur for one timeline time, independent of any earlier frame. */
export function computeZoomTimelineFrame({
	timeline,
	timeMs,
	stageSize,
	baseMask,
	motionBlurAmount,
}: {
	timeline: ZoomTimeline;
	timeMs: number;
	stageSize: { width: number; height: number };
	baseMask: StageRect;
	/** Framelo's zoomMotionBlur setting. */
	motionBlurAmount?: number;
}): ZoomTimelineFrame {
	const sample = timeline.sample(timeMs);
	if (
		stageSize.width <= 0 ||
		stageSize.height <= 0 ||
		baseMask.width <= 0 ||
		baseMask.height <= 0
	) {
		return { scale: 1, x: 0, y: 0, sample, focus: zoomTimelineFocus(sample), blur: NO_BLUR };
	}
	const transform = zoomTimelineTransform(sample, baseMask);
	const amount = normalizeZoomTimelineBlurAmount(motionBlurAmount);
	const blur =
		amount > 0 && timeMs > 0
			? resolveZoomTimelineBlur({
					current: transform,
					previous: zoomTimelineTransform(
						timeline.sample(Math.max(0, timeMs - ZOOM_TIMELINE_BLUR_WINDOW_MS)),
						baseMask,
					),
					baseMask,
					stageWidth: stageSize.width,
					amount,
				})
			: NO_BLUR;
	return { ...transform, sample, focus: zoomTimelineFocus(sample), blur };
}

/** Computes the frame at `timeMs` and applies it to the camera container and blur filters. */
export function applyZoomTimelineFrame(params: {
	timeline: ZoomTimeline;
	timeMs: number;
	cameraContainer: Container;
	motionBlurFilter?: MotionBlurFilter | null;
	zoomBlurFilter?: ZoomBlurFilter | null;
	stageSize: { width: number; height: number };
	baseMask: StageRect;
	motionBlurAmount?: number;
}): ZoomTimelineFrame {
	const frame = computeZoomTimelineFrame(params);
	params.cameraContainer.scale.set(frame.scale);
	params.cameraContainer.position.set(frame.x, frame.y);
	applyZoomTimelineBlur(frame.blur, params.motionBlurFilter, params.zoomBlurFilter);
	return frame;
}

/** The per-renderer camera state (preview and both exporters share this shape). */
export interface ZoomCameraState {
	/** Zoom amount. */
	scale: number;
	/** Scale actually applied to the camera container. */
	appliedScale: number;
	focusX: number;
	focusY: number;
	progress: number;
	x: number;
	y: number;
}

/** Records a timeline frame in a renderer's camera state (webcam and overlays read it). */
export function writeZoomTimelineCameraState(state: ZoomCameraState, frame: ZoomTimelineFrame) {
	state.scale = frame.sample.amount;
	state.progress = frame.sample.activity;
	state.focusX = frame.focus.cx;
	state.focusY = frame.focus.cy;
	state.appliedScale = frame.scale;
	state.x = frame.x;
	state.y = frame.y;
}
