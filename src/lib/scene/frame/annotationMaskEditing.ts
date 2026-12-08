// Mask keyframe editing (Cap's apps/desktop/src/routes/editor/masks.ts: keyframe upsert/remove).

import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { clamp } from "@/lib/valueNormalization";
import {
	type AnnotationMaskEffect,
	type AnnotationMaskKeyframes,
	createAnnotationMask,
	emptyMaskKeyframes,
	getActiveAnnotationMask,
	hasMaskKeyframes,
	resolveMaskState,
	sortByTime,
} from "./annotationMask";

/** Cap matches keyframes within 1e-3 s. */
const KEYFRAME_TIME_EPSILON_MS = 1;

function timeMatch(a: number, b: number): boolean {
	return Math.abs(a - b) < KEYFRAME_TIME_EPSILON_MS;
}

/** Cap's `upsertVectorKeyframe` / `upsertScalarKeyframe`: replace a keyframe at the same time or add one. */
export function upsertKeyframe<T extends { timeMs: number }>(
	keyframes: readonly T[],
	next: T,
): T[] {
	const index = keyframes.findIndex((key) => timeMatch(key.timeMs, next.timeMs));
	if (index >= 0) {
		const updated = [...keyframes];
		updated[index] = next;
		return sortByTime(updated);
	}
	return sortByTime([...keyframes, next]);
}

/** Cap's `removeKeyframeAt`. */
function removeKeyframeAt<T extends { timeMs: number }>(
	keyframes: readonly T[],
	timeMs: number,
): T[] {
	return keyframes.filter((key) => !timeMatch(key.timeMs, timeMs));
}

/** Milliseconds from the annotation start, or null when the playhead is outside the annotation. */
export function getMaskKeyframeTime(
	annotation: Pick<AnnotationRegion, "startMs" | "endMs">,
	playheadMs: number,
): number | null {
	if (!Number.isFinite(playheadMs)) return null;
	if (playheadMs < annotation.startMs || playheadMs > annotation.endMs) return null;
	return Math.round(playheadMs - annotation.startMs);
}

/** Records the current position, size (and spotlight intensity) as a keyframe at `relativeMs`. */
export function addMaskKeyframe(
	annotation: AnnotationRegion,
	relativeMs: number,
): AnnotationRegion {
	const mask = annotation.mask;
	if (!mask) return annotation;
	const state = resolveMaskState(annotation, annotation.startMs + relativeMs);
	return {
		...annotation,
		mask: {
			...mask,
			keyframes: {
				position: upsertKeyframe(mask.keyframes.position, {
					timeMs: relativeMs,
					...state.position,
				}),
				size: upsertKeyframe(mask.keyframes.size, { timeMs: relativeMs, ...state.size }),
				intensity:
					mask.effect === "spotlight"
						? upsertKeyframe(mask.keyframes.intensity, {
								timeMs: relativeMs,
								value: clamp(state.intensity, 0, 1),
							})
						: mask.keyframes.intensity,
			},
		},
	};
}

export function removeMaskKeyframe(
	annotation: AnnotationRegion,
	relativeMs: number,
): AnnotationRegion {
	const mask = annotation.mask;
	if (!mask) return annotation;
	// Removing the last keyframe of a track keeps its value as the static one.
	const state = resolveMaskState(annotation, annotation.startMs + relativeMs);
	const position = removeKeyframeAt(mask.keyframes.position, relativeMs);
	const size = removeKeyframeAt(mask.keyframes.size, relativeMs);
	const intensity = removeKeyframeAt(mask.keyframes.intensity, relativeMs);
	return {
		...annotation,
		position:
			position.length === 0 && mask.keyframes.position.length > 0
				? state.position
				: annotation.position,
		size: size.length === 0 && mask.keyframes.size.length > 0 ? state.size : annotation.size,
		mask: {
			...mask,
			intensity:
				intensity.length === 0 && mask.keyframes.intensity.length > 0
					? clamp(state.intensity, 0, 1)
					: mask.intensity,
			keyframes: { position, size, intensity },
		},
	};
}

/** Drops every keyframe and keeps what is shown at `timeMs` as the static mask. */
export function clearMaskKeyframes(annotation: AnnotationRegion, timeMs: number): AnnotationRegion {
	const mask = annotation.mask;
	if (!mask || !hasMaskKeyframes(mask)) return annotation;
	const state = resolveMaskState(annotation, timeMs);
	return {
		...annotation,
		position: state.position,
		size: state.size,
		mask: {
			...mask,
			intensity:
				mask.keyframes.intensity.length > 0 ? clamp(state.intensity, 0, 1) : mask.intensity,
			keyframes: emptyMaskKeyframes(),
		},
	};
}

/**
 * Applies a move or resize from the preview. A property that has keyframes gets a keyframe at
 * the playhead; one without keyframes changes its static value.
 */
export function applyAnnotationRectEdit(
	annotation: AnnotationRegion,
	edit: { position?: { x: number; y: number }; size?: { width: number; height: number } },
	playheadMs: number,
): AnnotationRegion {
	const mask = getActiveAnnotationMask(annotation);
	const relativeMs = mask ? getMaskKeyframeTime(annotation, playheadMs) : null;
	let next: AnnotationRegion = annotation;
	if (edit.position) {
		next =
			mask && relativeMs !== null && mask.keyframes.position.length > 0
				? withKeyframes(next, {
						position: upsertKeyframe(currentKeyframes(next).position, {
							timeMs: relativeMs,
							...edit.position,
						}),
					})
				: { ...next, position: edit.position };
	}
	if (edit.size) {
		next =
			mask && relativeMs !== null && mask.keyframes.size.length > 0
				? withKeyframes(next, {
						size: upsertKeyframe(currentKeyframes(next).size, {
							timeMs: relativeMs,
							...edit.size,
						}),
					})
				: { ...next, size: edit.size };
	}
	return next;
}

function currentKeyframes(annotation: AnnotationRegion): AnnotationMaskKeyframes {
	return annotation.mask?.keyframes ?? emptyMaskKeyframes();
}

function withKeyframes(
	annotation: AnnotationRegion,
	patch: Partial<AnnotationMaskKeyframes>,
): AnnotationRegion {
	const mask = annotation.mask;
	if (!mask) return annotation;
	return { ...annotation, mask: { ...mask, keyframes: { ...mask.keyframes, ...patch } } };
}

/** Switches the effect of a blur annotation; `undefined` restores the classic blur. */
export function setAnnotationMaskEffect(
	annotation: AnnotationRegion,
	effect: AnnotationMaskEffect | undefined,
): AnnotationRegion {
	if (!effect) {
		if (!annotation.mask) return annotation;
		const { mask: _mask, ...rest } = annotation;
		return rest;
	}
	return {
		...annotation,
		mask: annotation.mask ? { ...annotation.mask, effect } : createAnnotationMask(effect),
	};
}
