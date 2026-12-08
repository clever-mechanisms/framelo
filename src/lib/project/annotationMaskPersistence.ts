// Stored mask normalization (project files). Ported from Cap's `MaskSegment` deserialization.

import {
	type AnnotationMask,
	type AnnotationMaskKeyframes,
	DEFAULT_MASK_DARKNESS,
	DEFAULT_MASK_FADE_MS,
	DEFAULT_MASK_FEATHER,
	DEFAULT_MASK_INTENSITY,
	dedupeByTime,
	MAX_MASK_FADE_MS,
	normalizeMaskEffectAmount,
} from "../scene/frame/annotationMask";
import { clamp } from "../valueNormalization";

function finite(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function normalizeKeyframeList<T extends { timeMs: number }>(
	raw: unknown,
	read: (entry: Record<string, unknown>, timeMs: number) => T | null,
): T[] {
	if (!Array.isArray(raw)) return [];
	const items: T[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== "object") continue;
		const record = entry as Record<string, unknown>;
		if (!finite(record.timeMs)) continue;
		const item = read(record, Math.max(0, Math.round(record.timeMs)));
		if (item) items.push(item);
	}
	return dedupeByTime(items);
}

function normalizeKeyframes(raw: unknown): AnnotationMaskKeyframes {
	const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	return {
		position: normalizeKeyframeList(record.position, (entry, timeMs) =>
			finite(entry.x) && finite(entry.y) ? { timeMs, x: entry.x, y: entry.y } : null,
		),
		size: normalizeKeyframeList(record.size, (entry, timeMs) =>
			finite(entry.width) && finite(entry.height)
				? {
						timeMs,
						width: clamp(entry.width, 1, 10000),
						height: clamp(entry.height, 1, 10000),
					}
				: null,
		),
		intensity: normalizeKeyframeList(record.intensity, (entry, timeMs) =>
			finite(entry.value) ? { timeMs, value: clamp(entry.value, 0, 1) } : null,
		),
	};
}

/** Rebuilds a stored mask; anything that is not a known effect means "classic blur". */
export function normalizeAnnotationMask(raw: unknown): AnnotationMask | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const record = raw as Record<string, unknown>;
	const effect = record.effect;
	if (effect !== "pixelate" && effect !== "blur" && effect !== "spotlight") return undefined;
	return {
		effect,
		amount: normalizeMaskEffectAmount(finite(record.amount) ? record.amount : Number.NaN),
		feather: finite(record.feather) ? clamp(record.feather, 0, 1) : DEFAULT_MASK_FEATHER,
		darkness: finite(record.darkness) ? clamp(record.darkness, 0, 1) : DEFAULT_MASK_DARKNESS,
		intensity: finite(record.intensity)
			? clamp(record.intensity, 0, 1)
			: DEFAULT_MASK_INTENSITY,
		fadeMs: finite(record.fadeMs)
			? clamp(Math.round(record.fadeMs), 0, MAX_MASK_FADE_MS)
			: DEFAULT_MASK_FADE_MS,
		keyframes: normalizeKeyframes(record.keyframes),
	};
}

/** Spread into a normalized annotation: old projects without a mask keep no `mask` key at all. */
export function normalizeAnnotationMaskField(raw: unknown): { mask?: AnnotationMask } {
	const mask = normalizeAnnotationMask(raw);
	return mask ? { mask } : {};
}
