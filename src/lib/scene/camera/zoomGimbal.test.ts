import { expect, it } from "vitest";
import type { ZoomRegion } from "../model/zoom";
import { ZoomGimbal } from "./zoomGimbal";
import { focusToSoftTravelCenter, travelCenterToFocus, ZoomTimeline } from "./zoomTimeline";

const focus = { cx: 0.7, cy: 0.5 };
const region: ZoomRegion = { id: "click", depth: 6, startMs: 0, endMs: 5000, focus, mode: "auto" };
it("ignores idle jitter while continuing to measure velocity", () => {
	const gimbal = new ZoomGimbal(focus, 0);
	for (let i = 1; i < 200; i++) {
		expect(gimbal.track({ cx: 0.7 + 0.003 * Math.sin(i), cy: 0.5 }, 8 * i, 5)).toEqual(focus);
	}
});
it("anchors the approach on the click and follows after arrival", () => {
	const camera = new ZoomTimeline({
		zoomRegions: [region],
		cursorTelemetry: [
			{ timeMs: 480, cx: 0.72, cy: 0.5 },
			{ timeMs: 0, cx: 0.2, cy: 0.5 },
			{ timeMs: 200, cx: 0.4, cy: 0.5 },
			{ timeMs: 400, ...focus },
			{ timeMs: 600, cx: 0.9, cy: 0.5 },
		],
	});
	expect(camera.sample(200).centerX).toBeCloseTo(focusToSoftTravelCenter(focus.cx, 5), 6);
	expect(camera.sample(1200).centerX).toBeGreaterThan(0.95);
});
it("keeps the Smooth pan within 350 ms of a moving cursor during the optical ramp", () => {
	const cursorTelemetry = Array.from({ length: 101 }, (_, i) => ({
		timeMs: i * 16,
		cx: 0.3 + i * 0.004,
		cy: 0.5,
	}));
	const camera = new ZoomTimeline({
		zoomInDurationMs: 1522.575,
		zoomRegions: [{ ...region, focus: cursorTelemetry[0] }],
		cursorTelemetry,
	});
	expect(camera.sample(600).amount).toBeLessThan(3);
	for (let t = 720; t <= 1552; t += 16) {
		const frame = camera.sample(t);
		const center = travelCenterToFocus(frame.centerX, frame.amount);
		expect(Math.abs(center - (0.3 + t * 0.00025)) / 0.00025).toBeLessThan(350);
	}
});

it("advances on every sample during a steady pan without repeating deadzone steps", () => {
	const gimbal = new ZoomGimbal({ cx: 0.3, cy: 0.5 }, 0);
	let previous = 0.3;
	for (let t = 0; t <= 1000; t += 8) {
		const x = gimbal.track({ cx: 0.3 + t * 0.0004, cy: 0.5 }, t, 5).cx;
		if (t > 600) expect(x - previous).toBeCloseTo(0.0004 * 8, 4);
		previous = x;
	}
});
