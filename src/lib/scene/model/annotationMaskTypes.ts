export type AnnotationMaskEffect = "pixelate" | "blur" | "spotlight";

/** Keyframe times are milliseconds from the annotation start. */
interface MaskPositionKeyframe {
	timeMs: number;
	/** Top-left corner, in percent of the recording (like `AnnotationRegion.position`). */
	x: number;
	y: number;
}

interface MaskSizeKeyframe {
	timeMs: number;
	/** Percent of the recording (like `AnnotationRegion.size`). */
	width: number;
	height: number;
}

interface MaskIntensityKeyframe {
	timeMs: number;
	value: number;
}

export interface AnnotationMaskKeyframes {
	position: MaskPositionKeyframe[];
	size: MaskSizeKeyframe[];
	/** Spotlight strength (Cap's highlight opacity); sensitive masks ignore it, like Cap. */
	intensity: MaskIntensityKeyframe[];
}

export interface AnnotationMask {
	effect: AnnotationMaskEffect;
	/** Pixel size (pixelate) or blur radius (blur) at 1080p, Cap's 4-80. */
	amount: number;
	/** Soft edge of pixelate and blur, 0-1 of half the shorter side. Spotlight edges stay sharp. */
	feather: number;
	/** How dark the spotlight makes everything outside it, 0-1. */
	darkness: number;
	/** Spotlight strength, 0-1; multiplies the darkness. */
	intensity: number;
	/** Spotlight fade in and out. */
	fadeMs: number;
	keyframes: AnnotationMaskKeyframes;
}

export function hasMaskKeyframes(mask: AnnotationMask | undefined): boolean {
	if (!mask) return false;
	const { position, size, intensity } = mask.keyframes;
	return position.length > 0 || size.length > 0 || intensity.length > 0;
}

export function sortByTime<T extends { timeMs: number }>(items: T[]): T[] {
	return [...items].sort((a, b) => a.timeMs - b.timeMs);
}

/** Sorted, one keyframe per millisecond (the later entry wins, like an upsert). */
export function dedupeByTime<T extends { timeMs: number }>(items: T[]): T[] {
	const byTime = new Map<number, T>();
	for (const item of items) byTime.set(item.timeMs, item);
	return sortByTime([...byTime.values()]);
}
