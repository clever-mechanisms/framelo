import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import {
	computeFramingBoxRect,
	computeResizedZoomFrame,
	type FrameCorner,
	updateOverlayIndicator,
} from "./overlayUtils";

const mask = { x: 40, y: 20, width: 800, height: 450 };
const region: ZoomRegion = {
	id: "zoom",
	depth: 3,
	scale: 2.75,
	focus: { cx: 0.6, cy: 0.5 },
	startMs: 0,
	endMs: 2000,
	mode: "auto",
};

describe("preview frame", () => {
	it.each([
		"nw",
		"ne",
		"sw",
		"se",
	] as FrameCorner[])("anchors the opposite corner when resizing %s", (corner) => {
		const box = computeFramingBoxRect(mask, region.focus, 2);
		const sx = corner.endsWith("e") ? 1 : -1;
		const sy = corner.startsWith("s") ? 1 : -1;
		const anchor = {
			x: box.x + (sx < 0 ? box.width : 0),
			y: box.y + (sy < 0 ? box.height : 0),
		};
		const result = computeResizedZoomFrame(
			mask,
			box,
			corner,
			anchor.x + sx * 200,
			anchor.y + sy * 112.5,
		);
		expect(result.scale).toBe(4);
		const next = computeFramingBoxRect(mask, result.focus, result.scale);
		expect(next.x + (sx < 0 ? next.width : 0)).toBeCloseTo(anchor.x);
		expect(next.y + (sy < 0 ? next.height : 0)).toBeCloseTo(anchor.y);
		expect(computeResizedZoomFrame(mask, box, corner, anchor.x, anchor.y).scale).toBe(5);
	});
	it("shows a continuous-scale auto frame while paused and hides it during playback or deselection", () => {
		const overlayEl = { style: {}, clientWidth: 1000, clientHeight: 600 } as HTMLDivElement;
		const indicatorEl = { style: {} } as HTMLDivElement;
		const params = { overlayEl, indicatorEl, baseMask: mask, region, isPlaying: false };
		updateOverlayIndicator(params);
		expect(parseFloat(indicatorEl.style.width)).toBeCloseTo(800 / 2.75);
		expect(indicatorEl.style.display).toBe("block");
		updateOverlayIndicator({ ...params, isPlaying: true });
		expect(indicatorEl.style.display).toBe("none");
		updateOverlayIndicator({ ...params, region: null });
		expect(overlayEl.style.pointerEvents).toBe("none");
	});
});
