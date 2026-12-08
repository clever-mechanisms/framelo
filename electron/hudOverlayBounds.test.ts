import { describe, expect, it } from "vitest";

import {
	clampHudOverlayAnchor,
	getDefaultHudOverlayAnchor,
	getHudOverlayAnchorFromBarOffset,
	getHudOverlayCompactSize,
	resolveHudOverlayLayout,
} from "./hudOverlayBounds";

describe("HUD layout", () => {
	const workArea = {
		x: 0,
		y: 25,
		width: 1920,
		height: 1055,
	};

	it("sizes the idle HUD window for the bar and its popovers, not the display", () => {
		expect(getHudOverlayCompactSize(workArea)).toEqual({ width: 1040, height: 560 });
		expect(getHudOverlayCompactSize({ x: 0, y: 0, width: 640, height: 420 })).toEqual({
			width: 640,
			height: 420,
		});
	});

	it("bottom-centers the compact window by default", () => {
		expect(getDefaultHudOverlayAnchor(workArea)).toEqual({ x: 440, y: 520 });
		expect(resolveHudOverlayLayout({ workArea, anchor: null, fullWorkArea: false })).toEqual({
			bounds: { x: 440, y: 520, width: 1040, height: 560 },
			barOffset: { x: 0, y: 0 },
			fullWorkArea: false,
		});
	});

	it("moves the compact window to a dragged anchor without a bar offset", () => {
		expect(
			resolveHudOverlayLayout({
				workArea,
				anchor: { x: 200, y: 300 },
				fullWorkArea: false,
			}),
		).toEqual({
			bounds: { x: 200, y: 300, width: 1040, height: 560 },
			barOffset: { x: 0, y: 0 },
			fullWorkArea: false,
		});
	});

	it("clamps the compact window to the work area and moves the bar with CSS instead", () => {
		// The bar was dragged to the top-left corner: the window cannot follow
		// past the work area, so the remainder becomes a bar offset.
		expect(
			resolveHudOverlayLayout({
				workArea,
				anchor: { x: -150, y: -420 },
				fullWorkArea: false,
			}),
		).toEqual({
			bounds: { x: 0, y: 25, width: 1040, height: 560 },
			barOffset: { x: -150, y: -445 },
			fullWorkArea: false,
		});
	});

	it("covers the work area for the floating webcam preview and keeps the bar in place", () => {
		expect(
			resolveHudOverlayLayout({
				workArea,
				anchor: { x: 200, y: 300 },
				fullWorkArea: true,
			}),
		).toEqual({
			bounds: workArea,
			barOffset: { x: -240, y: -220 },
			fullWorkArea: true,
		});
		expect(resolveHudOverlayLayout({ workArea, anchor: null, fullWorkArea: true })).toEqual({
			bounds: workArea,
			barOffset: { x: 0, y: 0 },
			fullWorkArea: true,
		});
	});

	it("round-trips a settled bar offset back to the same anchor in both modes", () => {
		const anchor = { x: -150, y: 300 };
		for (const fullWorkArea of [false, true]) {
			const layout = resolveHudOverlayLayout({ workArea, anchor, fullWorkArea });
			expect(
				getHudOverlayAnchorFromBarOffset({
					bounds: layout.bounds,
					workArea,
					fullWorkArea,
					barOffset: layout.barOffset,
				}),
			).toEqual(anchor);
		}
	});

	it("keeps the dragged bar fully inside the display work area", () => {
		// Bar 560px wide, centered at the bottom of the 1040x560 anchored rect.
		const barEdges = { left: 240, top: 460, right: 800, bottom: 524 };

		expect(clampHudOverlayAnchor({ x: -1000, y: -1000 }, barEdges, workArea)).toEqual({
			x: -240,
			y: -435,
		});
		expect(clampHudOverlayAnchor({ x: 5000, y: 5000 }, barEdges, workArea)).toEqual({
			x: 1120,
			y: 556,
		});
		expect(clampHudOverlayAnchor({ x: 400, y: 300 }, barEdges, workArea)).toEqual({
			x: 400,
			y: 300,
		});
	});

	it("pins an oversized bar to the work area's top-left edge", () => {
		expect(
			clampHudOverlayAnchor(
				{ x: 300, y: 300 },
				{ left: 0, top: 0, right: 900, bottom: 600 },
				{ x: 0, y: 0, width: 800, height: 500 },
			),
		).toEqual({ x: 0, y: 0 });
	});
});
