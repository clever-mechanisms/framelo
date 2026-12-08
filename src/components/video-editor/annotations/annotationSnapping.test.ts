import { describe, expect, it } from "vitest";
import {
	buildResizeSnapSizes,
	buildSnapTargets,
	isSnapBypassed,
	resizeEdgesForDirection,
	resizeGuides,
	snapMovingRect,
} from "./annotationSnapping";

const FRAME = { x: 0, y: 0, w: 1000, h: 500 };

describe("buildSnapTargets", () => {
	it("adds frame edges and center lines on both axes", () => {
		const targets = buildSnapTargets(FRAME, []);
		expect(targets.v.map((line) => [line.pos, line.kind])).toEqual([
			[0, "frame-edge"],
			[500, "frame-center"],
			[1000, "frame-edge"],
		]);
		expect(targets.h.map((line) => [line.pos, line.kind])).toEqual([
			[0, "frame-edge"],
			[250, "frame-center"],
			[500, "frame-edge"],
		]);
	});

	it("adds other rects' edges/centers and skips degenerate rects", () => {
		const targets = buildSnapTargets(FRAME, [
			{ x: 100, y: 50, w: 200, h: 100 },
			{ x: 10, y: 10, w: 0, h: 20 },
			{ x: Number.NaN, y: 10, w: 20, h: 20 },
		]);
		expect(targets.v.slice(3).map((line) => [line.pos, line.kind])).toEqual([
			[100, "element-edge"],
			[200, "element-center"],
			[300, "element-edge"],
		]);
		expect(targets.h.slice(3).map((line) => line.pos)).toEqual([50, 100, 150]);
		expect(targets.v[3]).toMatchObject({ refStart: 50, refEnd: 150 });
	});
});

describe("snapMovingRect", () => {
	it("snaps the nearest anchor within the threshold and reports guides", () => {
		const targets = buildSnapTargets(FRAME, []);
		const result = snapMovingRect({ x: 4, y: 100, w: 100, h: 40 }, targets, 7, 7);
		expect(result.dx).toBe(-4);
		expect(result.dy).toBe(0);
		expect(result.guides).toEqual([
			{ axis: "v", pos: 0, start: 0, end: 500, kind: "frame-edge" },
		]);
	});

	it("leaves the rect alone when nothing is within the threshold", () => {
		const targets = buildSnapTargets(FRAME, []);
		const result = snapMovingRect({ x: 40, y: 100, w: 100, h: 40 }, targets, 7, 7);
		expect(result).toEqual({ dx: 0, dy: 0, guides: [] });
	});

	it("snaps the rect center onto the frame center lines", () => {
		const targets = buildSnapTargets(FRAME, []);
		// Center at (430, 253): frame center x=500 is out of reach, y=250 snaps.
		const result = snapMovingRect({ x: 380, y: 233, w: 100, h: 40 }, targets, 7, 7);
		expect(result.dx).toBe(0);
		expect(result.dy).toBe(-3);
		expect(result.guides[0]).toMatchObject({ axis: "h", pos: 250, kind: "frame-center" });
	});

	it("prefers a center line over an equally distant edge", () => {
		// Moving rect: left edge 597 is 3px from the other rect's 600 edge, and
		// its center 647 is 3px from that rect's 650 center line.
		const targets = buildSnapTargets(FRAME, [{ x: 600, y: 300, w: 100, h: 100 }]);
		const result = snapMovingRect({ x: 597, y: 20, w: 100, h: 40 }, targets, 7, 7);
		expect(result.dx).toBe(3);
		expect(result.guides[0].kind).toBe("element-center");
	});

	it("spans element guides across both aligned rects", () => {
		const targets = buildSnapTargets(FRAME, [{ x: 600, y: 300, w: 100, h: 100 }]);
		const result = snapMovingRect({ x: 602, y: 20, w: 30, h: 40 }, targets, 7, 7);
		expect(result.dx).toBe(-2);
		expect(result.guides).toEqual([
			{ axis: "v", pos: 600, start: 20, end: 400, kind: "element-edge" },
		]);
	});

	it("uses independent thresholds per axis", () => {
		const targets = buildSnapTargets(FRAME, []);
		const rect = { x: 5, y: 5, w: 100, h: 40 };
		expect(snapMovingRect(rect, targets, 4, 6)).toMatchObject({ dx: 0, dy: -5 });
		expect(snapMovingRect(rect, targets, 6, 4)).toMatchObject({ dx: -5, dy: 0 });
	});
});

describe("resize snapping", () => {
	it("maps handle directions to moving edges", () => {
		expect(resizeEdgesForDirection("bottomRight")).toEqual({
			left: false,
			right: true,
			top: false,
			bottom: true,
		});
		expect(resizeEdgesForDirection("topLeft")).toEqual({
			left: true,
			right: false,
			top: true,
			bottom: false,
		});
		expect(resizeEdgesForDirection("left")).toEqual({
			left: true,
			right: false,
			top: false,
			bottom: false,
		});
		expect(resizeEdgesForDirection("top")).toEqual({
			left: false,
			right: false,
			top: true,
			bottom: false,
		});
	});

	it("builds sizes that land a moving right/bottom edge on each line", () => {
		const targets = buildSnapTargets(FRAME, []);
		const sizes = buildResizeSnapSizes(
			{ x: 100, y: 100, w: 200, h: 50 },
			resizeEdgesForDirection("bottomRight"),
			targets,
		);
		expect(sizes.x).toEqual([400, 900]);
		expect(sizes.y).toEqual([150, 400]);
	});

	it("builds sizes for a moving left edge anchored on the right", () => {
		const targets = buildSnapTargets(FRAME, []);
		const sizes = buildResizeSnapSizes(
			{ x: 600, y: 100, w: 200, h: 50 },
			resizeEdgesForDirection("left"),
			targets,
		);
		// Right edge fixed at 800: lines 0 and 500 give widths 800 and 300.
		expect(sizes.x).toEqual([800, 300]);
		expect(sizes.y).toBeUndefined();
	});

	it("reports guides only for moving edges that sit on a line", () => {
		const targets = buildSnapTargets(FRAME, [{ x: 600, y: 300, w: 100, h: 100 }]);
		const edges = resizeEdgesForDirection("bottomRight");
		expect(resizeGuides({ x: 400, y: 100, w: 200, h: 200 }, edges, targets)).toEqual([
			{ axis: "v", pos: 600, start: 100, end: 400, kind: "element-edge" },
			{ axis: "h", pos: 300, start: 400, end: 700, kind: "element-edge" },
		]);
		// The fixed left edge on x=400 is not a guide; only moving edges count.
		expect(resizeGuides({ x: 0, y: 0, w: 123, h: 77 }, edges, targets)).toEqual([]);
	});
});

describe("isSnapBypassed", () => {
	it("bypasses snapping while Cmd or Ctrl is held", () => {
		expect(isSnapBypassed({ metaKey: true })).toBe(true);
		expect(isSnapBypassed({ ctrlKey: true })).toBe(true);
		expect(isSnapBypassed({ metaKey: false, ctrlKey: false })).toBe(false);
		expect(isSnapBypassed(null)).toBe(false);
	});
});
