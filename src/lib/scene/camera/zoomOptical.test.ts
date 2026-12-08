import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "../model/zoom";
import { createCursorFollowCameraState } from "./cursorFollowCamera";
import { resolveSceneZoomTarget } from "./sceneMotion";
import { opticalSpring } from "./zoomOptical";
import { focusToSoftTravelCenter, ZoomTimeline } from "./zoomTimeline";

const shot: ZoomRegion = {
	id: "a",
	startMs: 0,
	endMs: 4000,
	depth: 6,
	focus: { cx: 0.5, cy: 0.5 },
};

describe("optical camera", () => {
	it("keeps every interior focus visible with a margin, including the former high-zoom crop band", () => {
		// At the two physical image boundaries only an inclusive bound is possible.
		for (let percent = 110; percent <= 500; percent++) {
			const amount = percent / 100;
			for (let i = 0; i <= 1000; i++) {
				const focus = i / 1000;
				const c = focusToSoftTravelCenter(focus, amount);
				const left = c - c / amount;
				const right = c + (1 - c) / amount;
				const breathingRoom = Math.min(focus, 1 - focus, 0.12 / amount);
				if (left > focus - breathingRoom + 1e-12 || right < focus + breathingRoom - 1e-12) {
					throw new Error(
						`Focus ${focus} at ${amount}× has viewport [${left}, ${right}]`,
					);
				}
			}
		}
	});
	it("matches the analytic critically damped viewport width and never overshoots", () => {
		const camera = new ZoomTimeline({ zoomRegions: [shot] });
		const spring = opticalSpring({});
		const omega = Math.sqrt(spring.tension / spring.mass);
		expect(spring.friction / (2 * Math.sqrt(spring.tension * spring.mass))).toBeCloseTo(1, 12);
		for (let t = 8; t <= 2500; t += 8) {
			const width = 1 / camera.sample(t).amount;
			const elapsed = t / 1000;
			expect(width).toBeCloseTo(
				0.2 + 0.8 * (1 + omega * elapsed) * Math.exp(-omega * elapsed),
				4,
			);
			expect(width).toBeGreaterThanOrEqual(0.2);
		}
		expect(camera.sample(8000).amount).toBe(1);
	});
	it("pre-aims a second zoom when the previous shot is within 3% of identity", () => {
		const first = { ...shot, endMs: 1000, focus: { cx: 0.12, cy: 0.5 } };
		const solo = new ZoomTimeline({ zoomRegions: [first] });
		let startMs = 1000;
		while (solo.sample(startMs).amount > 1.02) startMs += 8;
		expect(solo.sample(startMs).amount).toBeGreaterThan(1.01);
		const camera = new ZoomTimeline({
			zoomRegions: [first, { ...shot, id: "b", startMs, focus: { cx: 1, cy: 0.5 } }],
		});
		expect(camera.sample(startMs + 8).centerX).toBe(1);
	});
});

it("uses the same fractional scale for both camera drivers", () => {
	const zoomRegions = [{ ...shot, scale: 2.75, depth: 2 as const }];
	expect(new ZoomTimeline({ zoomRegions }).sample(2400).amount).toBeCloseTo(2.75, 5);
	expect(
		resolveSceneZoomTarget({
			zoomRegions,
			timeMs: 2400,
			cursorFollowCamera: createCursorFollowCameraState(),
		}).scale,
	).toBe(2.75);
});
