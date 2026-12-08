/** Longest side a text raster may take (Apple GPUs take 16384 textures; half leaves headroom). */
export const MAX_TEXT_RASTER_SIDE = 8192;
/** Pixel budget for one text raster (64 MB of RGBA). */
export const MAX_TEXT_RASTER_PIXELS = 4096 * 4096;
/** Raster scales step by quarter octaves (×1.19), so a zoom re-rasterizes a few times, not every frame. */
const STEPS_PER_OCTAVE = 4;

/**
 * Device px per box px for a text raster that stays sharp at `scale` (the
 * camera zoom times any device pixel ratio): `scale` rounded up to the next
 * quarter octave, never below 1, and lowered only to keep a `logicalWidth` x
 * `logicalHeight` box inside the texture limits.
 */
export function bucketTextRasterScale(
	scale: number,
	logicalWidth: number,
	logicalHeight: number,
): number {
	const wanted = Number.isFinite(scale) && scale > 1 ? scale : 1;
	// The epsilon keeps an exact step (2, 2^1.25, ...) from rounding up to the next one.
	const bucket = 2 ** (Math.ceil(Math.log2(wanted) * STEPS_PER_OCTAVE - 1e-6) / STEPS_PER_OCTAVE);
	const width = Math.max(1, logicalWidth);
	const height = Math.max(1, logicalHeight);
	const limit = Math.min(
		MAX_TEXT_RASTER_SIDE / Math.max(width, height),
		Math.sqrt(MAX_TEXT_RASTER_PIXELS / (width * height)),
	);
	return Math.min(bucket, Math.max(1, limit));
}
