import { describe, expect, it } from "vitest";
import {
	clampZoomScale,
	formatZoomScaleLabel,
	nearestZoomDepth,
	resolveZoomScale,
	ZOOM_DEPTH_SCALES,
	ZOOM_DEPTHS,
} from "./zoom";

describe("continuous zoom scale", () => {
	it("resolves legacy depths and rejects invalid overrides", () => {
		for (const depth of ZOOM_DEPTHS)
			for (const scale of [undefined, 0, 1, NaN, Infinity, -2]) {
				expect(resolveZoomScale({ depth, scale })).toBe(ZOOM_DEPTH_SCALES[depth]);
			}
		expect(resolveZoomScale({ depth: 1, scale: 2.75 })).toBe(2.75);
		expect(resolveZoomScale({ depth: 2, scale: 1.02 })).toBe(1.1);
		expect(clampZoomScale(99)).toBe(5);
		expect(clampZoomScale(NaN)).toBe(1.8);
	});
	it("round-trips the chips and formats fractional values", () => {
		for (const d of ZOOM_DEPTHS) expect(nearestZoomDepth(ZOOM_DEPTH_SCALES[d])).toBe(d);
		expect(nearestZoomDepth(2.75)).toBe(4);
		expect([1.25, 1.5, 2.74999999, 5].map(formatZoomScaleLabel)).toEqual([
			"1.25×",
			"1.5×",
			"2.75×",
			"5×",
		]);
	});
});
