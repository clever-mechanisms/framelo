import { expect, it } from "vitest";
import type { ZoomRegion } from "../model/zoom";
import { sampleZoomGlide } from "./zoomGlideArc";
import { ZoomTimeline } from "./zoomTimeline";

const a: ZoomRegion = {
	id: "a",
	depth: 5,
	startMs: 0,
	endMs: 3000,
	focus: { cx: 0.2, cy: 0.5 },
	mode: "manual",
};
const b: ZoomRegion = { ...a, id: "b", startMs: 4000, endMs: 6500, focus: { cx: 0.8, cy: 0.5 } };
it("crosses the gap and pulls back to the optical midpoint before arriving at the incoming frame", () => {
	const camera = new ZoomTimeline({ zoomRegions: [a, b], connectZooms: true });
	const exit = camera.sample(3000);
	const mid = camera.sample(3500);
	expect(mid.amount).toBeCloseTo(3.5 * (1 - 0.5 * 0.6), 3);
	expect(mid.centerX).toBeCloseTo(0.5, 3);
	expect(camera.sample(4000).centerX).toBeCloseTo(camera.sample(6000).centerX, 5);
	expect(exit.amount).toBeCloseTo(camera.sample(4000).amount, 5);
});
it("uses the tracked exit to decide whether to glide", () => {
	const from = { ...a, mode: "auto" as const, focus: { cx: 0, cy: 0.5 } };
	const to = { ...b, focus: { cx: 1, cy: 0.5 } };
	const settings = { zoomRegions: [from, to], connectZooms: true };
	expect(new ZoomTimeline(settings).sample(3920).amount).toBeCloseTo(1, 3);
	const tracking = new ZoomTimeline({
		...settings,
		cursorTelemetry: [{ timeMs: 0, cx: 0.88, cy: 0.5 }],
	});
	expect(tracking.sample(3500).amount).toBeCloseTo(3.5, 4);
	expect(tracking.sample(3500).centerX).toBeGreaterThan(0.95);
});
it("reaches identity before a distant cut with Smooth zoom-out timing", () => {
	const camera = new ZoomTimeline({
		zoomRegions: [
			{ ...a, focus: { cx: 0, cy: 0 } },
			{ ...b, startMs: 3720, focus: { cx: 1, cy: 1 } },
		],
		connectZooms: true,
		zoomOutDurationMs: 1015.05,
	});
	expect(camera.sample(3712).amount).toBeCloseTo(1, 5);
	expect(camera.sample(3728).centerX).toBe(1);
});

it("interpolates nearby scales in reciprocal space without a dip", () => {
	expect(sampleZoomGlide(a.focus, a.focus, 2, 4, 500, 0.5)?.amount).toBeCloseTo(1 / 0.375, 8);
});
