import { describe, expect, it } from "vitest";
import {
	bucketTextRasterScale,
	MAX_TEXT_RASTER_PIXELS,
	MAX_TEXT_RASTER_SIDE,
} from "./textRasterScale";

describe("bucketTextRasterScale", () => {
	it("keeps base resolution without zoom", () => {
		expect(bucketTextRasterScale(1, 400, 200)).toBe(1);
		expect(bucketTextRasterScale(0.5, 400, 200)).toBe(1);
		expect(bucketTextRasterScale(Number.NaN, 400, 200)).toBe(1);
	});

	it("never rasterizes below the zoom it is shown at", () => {
		for (let scale = 1; scale <= 6; scale += 0.01) {
			const bucket = bucketTextRasterScale(scale, 400, 200);
			expect(bucket).toBeGreaterThanOrEqual(scale - 1e-9);
			expect(bucket).toBeLessThan(scale * 2 ** 0.25 + 1e-9);
		}
	});

	it("lands exactly on whole octaves", () => {
		expect(bucketTextRasterScale(2, 400, 200)).toBe(2);
		expect(bucketTextRasterScale(4, 400, 200)).toBe(4);
		expect(bucketTextRasterScale(2.0001, 400, 200)).toBeCloseTo(2 ** 1.25);
	});

	it("changes a few times over a zoom, not every frame", () => {
		const buckets = new Set<number>();
		for (let frame = 0; frame <= 60; frame += 1) {
			buckets.add(bucketTextRasterScale(1 + frame / 60, 400, 200));
		}
		// 1 → 2 crosses the quarter-octave steps 1, 1.19, 1.41, 1.68, 2.
		expect(buckets.size).toBe(5);
	});

	it("stays inside the texture limits", () => {
		const wide = bucketTextRasterScale(8, 3000, 100);
		expect(3000 * wide).toBeLessThanOrEqual(MAX_TEXT_RASTER_SIDE + 1e-6);
		const big = bucketTextRasterScale(8, 1920, 1080);
		expect(1920 * 1080 * big * big).toBeLessThanOrEqual(MAX_TEXT_RASTER_PIXELS + 1e-3);
		// A box already past the limits keeps base resolution rather than shrinking.
		expect(bucketTextRasterScale(4, 10000, 10000)).toBe(1);
	});
});
