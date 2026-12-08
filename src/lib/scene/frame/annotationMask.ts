// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/mask.rs
// Also: crates/project/mask-effects.json, crates/project/src/configuration.rs (MaskSegment),
// apps/desktop/src/routes/editor/masks.ts (defaults, keyframe upsert/remove).
//
// Masks are blur annotations with a `mask` field. Without it a blur annotation keeps the classic
// blur (CSS backdrop blur in the preview, canvas blur in export) and renders exactly as before.
//
// Tracking: every mask follows the zoom camera like the other annotations (Cap draws masks in
// output space). For pixelate and soft blur the pixel grid and the blur radius scale with the
// camera too, so zooming into a masked area never reveals more detail. At camera scale 1 the
// math is Cap's. Spotlight dims the whole output frame outside its (camera-tracked) rectangle.

import { isAnnotationActiveAtTime } from "@/lib/scene/frame/annotationVisibility";
import {
	type AnnotationMask,
	type AnnotationMaskEffect,
	type AnnotationMaskKeyframes,
	dedupeByTime,
	hasMaskKeyframes,
	sortByTime,
} from "@/lib/scene/model/annotationMaskTypes";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { clamp } from "@/lib/valueNormalization";

export {
	type AnnotationMask,
	type AnnotationMaskEffect,
	type AnnotationMaskKeyframes,
	dedupeByTime,
	hasMaskKeyframes,
	sortByTime,
};

/** Cap's `mask-effects.json`. Framelo stores the effect explicitly, so the blur offset is unused. */
export const MASK_EFFECT_CONTRACT = {
	blurEncodingOffset: 1000,
	defaultAmount: 16,
	minAmount: 4,
	maxAmount: 80,
} as const;
/** Effect amounts are authored for a 1080p output and scale with the output height. */
const MASK_EFFECT_BASE_HEIGHT = 1080;
export const DEFAULT_MASK_FEATHER = 0.1;
export const DEFAULT_MASK_DARKNESS = 0.5;
export const DEFAULT_MASK_INTENSITY = 1;
/** Cap's `MaskSegment::default_fade_duration` (0.15 s). */
export const DEFAULT_MASK_FADE_MS = 150;
export const MAX_MASK_FADE_MS = 2000;
/** Cap's minimum mask size (normalized). */
const MIN_MASK_SIZE = 0.01;
const MIN_MASK_FEATHER = 0.0001;

export function isSensitiveMaskEffect(effect: AnnotationMaskEffect): boolean {
	return effect !== "spotlight";
}

/** Cap's `normalize_effect_amount`: missing or non-positive amounts fall back to a visible default. */
export function normalizeMaskEffectAmount(amount: number): number {
	if (!Number.isFinite(amount) || amount <= 0) return MASK_EFFECT_CONTRACT.defaultAmount;
	return Math.min(
		Math.max(amount, MASK_EFFECT_CONTRACT.minAmount),
		MASK_EFFECT_CONTRACT.maxAmount,
	);
}

export function emptyMaskKeyframes(): AnnotationMaskKeyframes {
	return { position: [], size: [], intensity: [] };
}

/** Cap's `defaultMaskSegment`, for the chosen effect. */
export function createAnnotationMask(effect: AnnotationMaskEffect): AnnotationMask {
	return {
		effect,
		amount: MASK_EFFECT_CONTRACT.defaultAmount,
		feather: DEFAULT_MASK_FEATHER,
		darkness: DEFAULT_MASK_DARKNESS,
		intensity: DEFAULT_MASK_INTENSITY,
		fadeMs: DEFAULT_MASK_FADE_MS,
		keyframes: emptyMaskKeyframes(),
	};
}

/**
 * The mask that renders: only blur annotations have one. A mask kept on another type (the user
 * switched a masked blur to text, say) stays stored for switching back but does nothing.
 */
export function getActiveAnnotationMask(
	annotation: Pick<AnnotationRegion, "type" | "mask">,
): AnnotationMask | undefined {
	return annotation.type === "blur" ? annotation.mask : undefined;
}

// ---------------------------------------------------------------------------------------------
// Interpolation (Cap's `interpolate_vector` / `interpolate_scalar`: linear, segment-relative,
// held before the first and after the last keyframe)

function interpolateKeyframes<T extends { timeMs: number }, V>(
	base: V,
	keys: readonly T[],
	timeMs: number,
	value: (key: T) => V,
	lerp: (from: V, to: V, t: number) => V,
): V {
	const sorted = sortByTime([...keys]);
	const last = sorted.at(-1);
	if (last === undefined) return base;
	if (timeMs <= sorted[0].timeMs) return value(sorted[0]);
	for (let index = 1; index < sorted.length; index++) {
		const prev = sorted[index - 1];
		const next = sorted[index];
		if (timeMs <= next.timeMs) {
			const span = Math.max(next.timeMs - prev.timeMs, 1e-6);
			const t = clamp((timeMs - prev.timeMs) / span, 0, 1);
			return lerp(value(prev), value(next), t);
		}
	}
	return value(last);
}

const lerpNumber = (from: number, to: number, t: number) => from + (to - from) * t;

export interface ResolvedMaskState {
	position: { x: number; y: number };
	size: { width: number; height: number };
	intensity: number;
}

/** Keyframed position, size and spotlight intensity of a mask at a timeline time. */
export function resolveMaskState(
	annotation: Pick<AnnotationRegion, "startMs" | "position" | "size" | "mask">,
	timeMs: number,
): ResolvedMaskState {
	const relativeMs = Math.max(0, timeMs - annotation.startMs);
	const keyframes = annotation.mask?.keyframes ?? emptyMaskKeyframes();
	const position = interpolateKeyframes(
		{ x: annotation.position.x, y: annotation.position.y },
		keyframes.position,
		relativeMs,
		(key) => ({ x: key.x, y: key.y }),
		(from, to, t) => ({ x: lerpNumber(from.x, to.x, t), y: lerpNumber(from.y, to.y, t) }),
	);
	const size = interpolateKeyframes(
		{ width: annotation.size.width, height: annotation.size.height },
		keyframes.size,
		relativeMs,
		(key) => ({ width: key.width, height: key.height }),
		(from, to, t) => ({
			width: lerpNumber(from.width, to.width, t),
			height: lerpNumber(from.height, to.height, t),
		}),
	);
	const intensity = interpolateKeyframes(
		annotation.mask?.intensity ?? DEFAULT_MASK_INTENSITY,
		keyframes.intensity,
		relativeMs,
		(key) => key.value,
		lerpNumber,
	);
	return { position, size, intensity };
}

/** The annotation with its keyframed rectangle at `timeMs`; the same object when nothing moves. */
export function resolveAnnotationAtTime(
	annotation: AnnotationRegion,
	timeMs: number,
): AnnotationRegion {
	const keyframes = getActiveAnnotationMask(annotation)?.keyframes;
	if (!keyframes || (keyframes.position.length === 0 && keyframes.size.length === 0)) {
		return annotation;
	}
	const state = resolveMaskState(annotation, timeMs);
	return { ...annotation, position: state.position, size: state.size };
}

// ---------------------------------------------------------------------------------------------
// Frame preparation (Cap's `interpolate_masks`)

export interface MaskFrameGeometry {
	/** Output frame (export size, or the preview stage in CSS px). */
	frameWidth: number;
	frameHeight: number;
	/** The recording rectangle inside the frame, before the camera. */
	recordingRect: { x: number; y: number; width: number; height: number };
	/** The zoom camera: frame = scene * scale + (x, y). */
	camera: { scale: number; x: number; y: number };
}

export interface PreparedMask {
	id: string;
	effect: AnnotationMaskEffect;
	/** Mask rectangle in frame pixels, after the camera. */
	rect: { x: number; y: number; width: number; height: number };
	/** Cap's uniforms, in output uv (0-1 of the frame). */
	center: { x: number; y: number };
	size: { x: number; y: number };
	feather: number;
	/** Pixel size or blur radius in frame pixels (0 for spotlight). */
	effectSize: number;
	/** Where the pixel grid starts, in frame pixels: content (0, 0) seen through the camera. */
	gridOrigin: { x: number; y: number };
	/** 1 for sensitive masks; spotlight strength after the fade. */
	opacity: number;
	darkness: number;
}

/** Active masks at `timeMs`, bottom to top (zIndex, stable). */
export function prepareAnnotationMasks(
	annotations: readonly AnnotationRegion[],
	timeMs: number,
	geometry: MaskFrameGeometry,
): PreparedMask[] {
	const frameWidth = Math.max(1, geometry.frameWidth);
	const frameHeight = Math.max(1, geometry.frameHeight);
	const { recordingRect, camera } = geometry;
	const cameraScale = Number.isFinite(camera.scale) && camera.scale > 0 ? camera.scale : 1;
	const ordered = annotations
		.map((annotation, index) => ({ annotation, index }))
		.filter(
			({ annotation }) =>
				annotation.type === "blur" &&
				annotation.mask !== undefined &&
				isAnnotationActiveAtTime(annotation, timeMs),
		)
		.sort((a, b) => a.annotation.zIndex - b.annotation.zIndex || a.index - b.index);

	const prepared: PreparedMask[] = [];
	for (const { annotation } of ordered) {
		const mask = annotation.mask as AnnotationMask;
		const state = resolveMaskState(annotation, timeMs);
		const width = Math.max(
			MIN_MASK_SIZE * recordingRect.width,
			(state.size.width / 100) * recordingRect.width,
		);
		const height = Math.max(
			MIN_MASK_SIZE * recordingRect.height,
			(state.size.height / 100) * recordingRect.height,
		);
		const sceneX = recordingRect.x + (state.position.x / 100) * recordingRect.width;
		const sceneY = recordingRect.y + (state.position.y / 100) * recordingRect.height;
		const rect = {
			x: sceneX * cameraScale + camera.x,
			y: sceneY * cameraScale + camera.y,
			width: width * cameraScale,
			height: height * cameraScale,
		};
		const hasArea = rect.width > 0 && rect.height > 0;
		if (!hasArea) continue;

		const size = { x: rect.width / frameWidth, y: rect.height / frameHeight };
		const center = {
			x: (rect.x + rect.width / 2) / frameWidth,
			y: (rect.y + rect.height / 2) / frameHeight,
		};
		const sensitive = isSensitiveMaskEffect(mask.effect);
		const minAxis = Math.abs(Math.min(size.x, size.y));
		const feather = Math.max(
			minAxis * 0.5 * Math.max(sensitive ? mask.feather : 0, 0),
			MIN_MASK_FEATHER,
		);

		let opacity = 1;
		if (!sensitive) {
			let intensity = state.intensity;
			const fadeMs = Math.max(0, mask.fadeMs);
			if (fadeMs > 0) {
				const fadeIn = Math.min(Math.max(0, timeMs - annotation.startMs) / fadeMs, 1);
				const fadeOut = Math.min(Math.max(0, annotation.endMs - timeMs) / fadeMs, 1);
				intensity *= fadeIn * fadeOut;
			}
			opacity = clamp(intensity, 0, 1);
		}

		prepared.push({
			id: annotation.id,
			effect: mask.effect,
			rect,
			center,
			size,
			feather,
			effectSize: sensitive
				? normalizeMaskEffectAmount(mask.amount) *
					(frameHeight / MASK_EFFECT_BASE_HEIGHT) *
					cameraScale
				: 0,
			gridOrigin: { x: camera.x, y: camera.y },
			opacity,
			darkness: clamp(mask.darkness, 0, 1),
		});
	}
	return prepared;
}

/** Spotlight dimming outside the rectangle (Cap's highlight: rgb * (1 - darkness * opacity)). */
export function getSpotlightDim(mask: Pick<PreparedMask, "darkness" | "opacity">): number {
	return clamp(mask.darkness * mask.opacity, 0, 1);
}

/** Classic blurs and spotlights are drawn on the 2D canvas; pixelate and soft blur run in Pixi. */
export function isCanvasCompositedAnnotation(annotation: AnnotationRegion): boolean {
	return (
		annotation.type === "blur" &&
		(annotation.mask === undefined || annotation.mask.effect === "spotlight")
	);
}

export function isPixelMaskAnnotation(annotation: AnnotationRegion): boolean {
	return (
		annotation.type === "blur" &&
		annotation.mask !== undefined &&
		isSensitiveMaskEffect(annotation.mask.effect)
	);
}

/**
 * Dims the frame outside each spotlight, in order, the way Cap's highlight pass does.
 * The inner edge is sharp (Cap forces the highlight feather to 0).
 */
export function renderSpotlightMasks(
	ctx: CanvasRenderingContext2D,
	masks: readonly PreparedMask[],
	frameWidth: number,
	frameHeight: number,
): void {
	for (const mask of masks) {
		if (mask.effect !== "spotlight") continue;
		const dim = getSpotlightDim(mask);
		if (dim <= 0) continue;
		ctx.save();
		ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
		ctx.beginPath();
		ctx.rect(0, 0, frameWidth, frameHeight);
		ctx.rect(mask.rect.x, mask.rect.y, mask.rect.width, mask.rect.height);
		ctx.fill("evenodd");
		ctx.restore();
	}
}

// ---------------------------------------------------------------------------------------------
// Keyframe times as the inspector and timeline show them

/** A keyframe time (ms from the annotation start) as the inspector and timeline show it. */
export function formatMaskKeyframeTime(ms: number): string {
	return `${(ms / 1000).toFixed(2)} s`;
}

/** Every keyframe time of the mask, sorted and unique. */
export function listMaskKeyframeTimes(mask: AnnotationMask | undefined): number[] {
	if (!mask) return [];
	const times = new Set<number>();
	for (const key of mask.keyframes.position) times.add(key.timeMs);
	for (const key of mask.keyframes.size) times.add(key.timeMs);
	for (const key of mask.keyframes.intensity) times.add(key.timeMs);
	return [...times].sort((a, b) => a - b);
}
