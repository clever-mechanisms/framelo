import { describe, expect, it } from "vitest";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { getZoomBlurRay, MAX_ZOOM_RAY_UV } from "../frame/zoomBlurFilter";
import { ZoomTimeline } from "./zoomTimeline";
import {
	applyZoomTimelineBlur,
	computeZoomTimelineFrame,
	normalizeZoomTimelineBlurAmount,
	resolveZoomTimelineBlur,
	ZOOM_TIMELINE_BLUR_WINDOW_MS,
	zoomTimelineFocus,
	zoomTimelineTransform,
} from "./zoomTimelineMotion";

const stageSize = { width: 1600, height: 900 };
const baseMask = { x: 80, y: 45, width: 1440, height: 810 };

function region(id: string, startMs: number, endMs: number, focus = { cx: 0.5, cy: 0.5 }) {
	return { id, startMs, endMs, depth: 4, focus, mode: "manual" } satisfies ZoomRegion;
}

describe("zoomTimelineTransform", () => {
	it("is the identity at amount 1 whatever the center", () => {
		expect(
			zoomTimelineTransform({ amount: 1, centerX: 0.1, centerY: 0.9, activity: 0 }, baseMask),
		).toEqual({ scale: 1, x: 0, y: 0 });
	});

	it("keeps the content point at the travel center fixed and the card covering the mask", () => {
		for (const [centerX, centerY] of [
			[0, 0],
			[1, 1],
			[0.3, 0.8],
		]) {
			const transform = zoomTimelineTransform(
				{ amount: 2.5, centerX, centerY, activity: 1 },
				baseMask,
			);
			const pivot = {
				x: baseMask.x + centerX * baseMask.width,
				y: baseMask.y + centerY * baseMask.height,
			};
			expect(pivot.x * transform.scale + transform.x).toBeCloseTo(pivot.x, 9);
			expect(pivot.y * transform.scale + transform.y).toBeCloseTo(pivot.y, 9);
			const left = baseMask.x * transform.scale + transform.x;
			const right = (baseMask.x + baseMask.width) * transform.scale + transform.x;
			expect(left).toBeLessThanOrEqual(baseMask.x + 1e-9);
			expect(right).toBeGreaterThanOrEqual(baseMask.x + baseMask.width - 1e-9);
		}
	});

	it("matches the legacy focus transform for a centered card", () => {
		const sample = { amount: 2, centerX: 0.25, centerY: 0.6, activity: 1 };
		const focus = zoomTimelineFocus(sample);
		const transform = zoomTimelineTransform(sample, baseMask);
		// Legacy: the focus point lands on the stage center.
		const focusPx = {
			x: baseMask.x + focus.cx * baseMask.width,
			y: baseMask.y + focus.cy * baseMask.height,
		};
		expect(focusPx.x * transform.scale + transform.x).toBeCloseTo(stageSize.width / 2, 9);
		expect(focusPx.y * transform.scale + transform.y).toBeCloseTo(stageSize.height / 2, 9);
	});
});

describe("resolveZoomTimelineBlur", () => {
	const identity = { scale: 1, x: 0, y: 0 };

	it("has no blur when the camera is still or the amount is off", () => {
		expect(
			resolveZoomTimelineBlur({
				current: identity,
				previous: identity,
				baseMask,
				stageWidth: stageSize.width,
				amount: 1,
			}),
		).toEqual({ mode: "none" });
		expect(
			resolveZoomTimelineBlur({
				current: { scale: 1.2, x: -100, y: -50 },
				previous: identity,
				baseMask,
				stageWidth: stageSize.width,
				amount: 0,
			}),
		).toEqual({ mode: "none" });
	});

	it("uses radial blur toward the scale origin while zooming", () => {
		const pivot = { x: 400, y: 300 };
		const at = (scale: number) => ({
			scale,
			x: pivot.x * (1 - scale),
			y: pivot.y * (1 - scale),
		});
		const blur = resolveZoomTimelineBlur({
			current: at(1.1),
			previous: at(1.05),
			baseMask,
			stageWidth: stageSize.width,
			amount: 1,
		});
		expect(blur.mode).toBe("zoom");
		if (blur.mode !== "zoom") return;
		expect(blur.center.x).toBeCloseTo(pivot.x, 6);
		expect(blur.center.y).toBeCloseTo(pivot.y, 6);
		expect(blur.strength).toBeCloseTo(1.1 / 1.05 - 1, 6);
	});

	it("caps the radial strength", () => {
		const blur = resolveZoomTimelineBlur({
			current: { scale: 5, x: -4 * 800, y: -4 * 450 },
			previous: identity,
			baseMask,
			stageWidth: stageSize.width,
			amount: 1,
		});
		expect(blur).toMatchObject({ mode: "zoom", strength: 0.5 });
	});

	it("smears along a pan, capped at 15 % of the card", () => {
		const blur = resolveZoomTimelineBlur({
			current: { scale: 2, x: -820, y: -450 },
			previous: { scale: 2, x: -800, y: -450 },
			baseMask,
			stageWidth: stageSize.width,
			amount: 1,
		});
		expect(blur.mode).toBe("move");
		if (blur.mode !== "move") return;
		expect(blur.velocity.x).toBeCloseTo(-20, 6);
		expect(blur.velocity.y).toBeCloseTo(0, 6);

		const capped = resolveZoomTimelineBlur({
			current: { scale: 2, x: -2000, y: -450 },
			previous: { scale: 2, x: -800, y: -450 },
			baseMask,
			stageWidth: stageSize.width,
			amount: 1,
		});
		if (capped.mode !== "move") throw new Error("expected a pan smear");
		expect(Math.abs(capped.velocity.x)).toBeCloseTo(0.15 * baseMask.width * 2, 6);
	});

	it("makes the same decision at preview and export resolution", () => {
		const scaleBy = (factor: number) => ({
			mask: {
				x: baseMask.x * factor,
				y: baseMask.y * factor,
				width: baseMask.width * factor,
				height: baseMask.height * factor,
			},
			current: { scale: 2, x: -800.5 * factor, y: -450 * factor },
			previous: { scale: 2, x: -800 * factor, y: -450 * factor },
		});
		const small = scaleBy(0.5);
		const large = scaleBy(2.4);
		const smallBlur = resolveZoomTimelineBlur({
			...small,
			baseMask: small.mask,
			stageWidth: stageSize.width * 0.5,
			amount: 1,
		});
		const largeBlur = resolveZoomTimelineBlur({
			...large,
			baseMask: large.mask,
			stageWidth: stageSize.width * 2.4,
			amount: 1,
		});
		expect(smallBlur.mode).toBe(largeBlur.mode);
		if (smallBlur.mode === "move" && largeBlur.mode === "move") {
			expect(largeBlur.velocity.x / smallBlur.velocity.x).toBeCloseTo(4.8, 6);
		}
	});
});

describe("normalizeZoomTimelineBlurAmount", () => {
	it("maps the on/off toggle to Cap's 0 / 1", () => {
		expect(normalizeZoomTimelineBlurAmount(0)).toBe(0);
		expect(normalizeZoomTimelineBlurAmount(0.35)).toBe(1);
		expect(normalizeZoomTimelineBlurAmount(2)).toBe(1);
		expect(normalizeZoomTimelineBlurAmount(undefined)).toBe(0);
	});
});

describe("computeZoomTimelineFrame", () => {
	it("derives the blur from the timeline itself, so any frame order gives the same frame", () => {
		const zoomRegions = [region("a", 300, 1500, { cx: 0.2, cy: 0.3 }), region("b", 1500, 3000)];
		const frameAt = (camera: ZoomTimeline, timeMs: number) =>
			computeZoomTimelineFrame({
				timeline: camera,
				timeMs,
				stageSize,
				baseMask,
				motionBlurAmount: 0.35,
			});
		const times = Array.from({ length: 240 }, (_, index) => (index * 1000) / 60);
		const played = new ZoomTimeline({ zoomRegions });
		const playedFrames = times.map((t) => frameAt(played, t));

		const scrubbed = new ZoomTimeline({ zoomRegions });
		for (const index of [...times.keys()].reverse()) {
			expect(frameAt(scrubbed, times[index])).toEqual(playedFrames[index]);
		}
		expect(playedFrames.some((frame) => frame.blur.mode === "zoom")).toBe(true);
		expect(playedFrames[0].blur).toEqual({ mode: "none" });
	});

	it("blurs toward the same origin at every output size, also for centered and edge zooms", () => {
		// Zooms about the card center or an edge-snapped center make the corner trajectories
		// collinear or keep an edge in place; float noise must not change the blur per size.
		const layoutAt = (stageWidth: number) => {
			const k = stageWidth / stageSize.width;
			return {
				k,
				stageSize: { width: stageWidth, height: stageSize.height * k },
				baseMask: {
					x: baseMask.x * k,
					y: baseMask.y * k,
					width: baseMask.width * k,
					height: baseMask.height * k,
				},
			};
		};
		let zoomFrames = 0;
		for (const [cx, cy] of [
			[0.5, 0.5],
			[0, 0],
			[1, 1],
			[0, 0.5],
			[1, 0],
			[0.3, 0.7],
		]) {
			const camera = new ZoomTimeline({ zoomRegions: [region("a", 500, 2000, { cx, cy })] });
			for (let timeMs = 400; timeMs < 3500; timeMs += 1000 / 60) {
				const { k: referenceK, ...referenceLayout } = layoutAt(1246);
				const reference = computeZoomTimelineFrame({
					timeline: camera,
					timeMs,
					...referenceLayout,
					motionBlurAmount: 0.35,
				});
				if (reference.blur.mode === "zoom") zoomFrames += 1;
				for (const width of [997, 1920, 2560, 3840]) {
					const { k, ...layout } = layoutAt(width);
					const scaled = computeZoomTimelineFrame({
						timeline: camera,
						timeMs,
						...layout,
						motionBlurAmount: 0.35,
					});
					expect(scaled.blur.mode).toBe(reference.blur.mode);
					if (reference.blur.mode === "zoom" && scaled.blur.mode === "zoom") {
						expect(scaled.blur.strength).toBeCloseTo(reference.blur.strength, 9);
						expect(scaled.blur.center.x / k).toBeCloseTo(
							reference.blur.center.x / referenceK,
							3,
						);
						expect(scaled.blur.center.y / k).toBeCloseTo(
							reference.blur.center.y / referenceK,
							3,
						);
						// The ray cap scales with the output too.
						expect(scaled.blur.cardSize.width / k).toBeCloseTo(
							reference.blur.cardSize.width / referenceK,
							3,
						);
					}
				}
			}
		}
		expect(zoomFrames).toBeGreaterThan(50);
	});

	it("blurs a zoom about the card center toward the card center", () => {
		const camera = new ZoomTimeline({ zoomRegions: [region("a", 500, 2000)] });
		const frame = computeZoomTimelineFrame({
			timeline: camera,
			timeMs: 560,
			stageSize,
			baseMask,
			motionBlurAmount: 0.35,
		});
		if (frame.blur.mode !== "zoom") throw new Error("expected a radial blur");
		expect(frame.blur.center.x).toBeCloseTo(baseMask.x + baseMask.width / 2, 6);
		expect(frame.blur.center.y).toBeCloseTo(baseMask.y + baseMask.height / 2, 6);
	});

	it("caps the radial rays of a deep zoom at Cap's 0.10 of the card, at every output size", () => {
		// Depth 6 (5x) about an off-center focus: the first zoom-in frames, with the card still
		// near 1x, have the longest uncapped rays (up to ~0.15 of the card at the far corner).
		const camera = new ZoomTimeline({
			zoomRegions: [{ ...region("a", 300, 2500, { cx: 0.15, cy: 0.2 }), depth: 6 }],
		});
		let cappedFrames = 0;
		let longestUncappedUv = 0;
		for (const width of [1246, 1920, 3840]) {
			const k = width / stageSize.width;
			const layout = {
				stageSize: { width, height: stageSize.height * k },
				baseMask: {
					x: baseMask.x * k,
					y: baseMask.y * k,
					width: baseMask.width * k,
					height: baseMask.height * k,
				},
			};
			for (let timeMs = 0; timeMs < 4000; timeMs += 1000 / 60) {
				const { blur } = computeZoomTimelineFrame({
					timeline: camera,
					timeMs,
					...layout,
					motionBlurAmount: 0.35,
				});
				if (blur.mode !== "zoom") continue;
				let capped = false;
				for (const point of [
					{ x: 0, y: 0 },
					{ x: width, y: 0 },
					{ x: 0, y: layout.stageSize.height },
					{ x: width, y: layout.stageSize.height },
					{ x: width / 2, y: layout.stageSize.height / 2 },
				]) {
					const ray = getZoomBlurRay(point, blur.center, blur.strength, blur.cardSize);
					const rayUv = Math.hypot(
						ray.x / blur.cardSize.width,
						ray.y / blur.cardSize.height,
					);
					expect(rayUv).toBeLessThanOrEqual(MAX_ZOOM_RAY_UV + 1e-9);
					const uncapped = getZoomBlurRay(point, blur.center, blur.strength);
					const uncappedUv = Math.hypot(
						uncapped.x / blur.cardSize.width,
						uncapped.y / blur.cardSize.height,
					);
					longestUncappedUv = Math.max(longestUncappedUv, uncappedUv);
					if (uncappedUv > MAX_ZOOM_RAY_UV + 1e-6) {
						capped = true;
						// Shortened, never turned: still toward the blur origin.
						expect(ray.x * uncapped.y - ray.y * uncapped.x).toBeCloseTo(0, 6);
						expect(Math.sign(ray.x)).toBe(Math.sign(uncapped.x));
					} else {
						expect(ray.x).toBeCloseTo(uncapped.x, 9);
						expect(ray.y).toBeCloseTo(uncapped.y, 9);
					}
				}
				if (capped) cappedFrames += 1;
			}
		}
		expect(longestUncappedUv).toBeGreaterThan(0.12);
		// The same frames are capped at every output size.
		expect(cappedFrames).toBeGreaterThan(0);
		expect(cappedFrames % 3).toBe(0);
	});

	it("looks back exactly one 60 fps frame", () => {
		expect(ZOOM_TIMELINE_BLUR_WINDOW_MS).toBeCloseTo(16.6667, 3);
	});

	it("applies the blur to the Pixi filters as Cap's kernels", () => {
		const motion = {
			velocity: { x: 1, y: 1 },
			kernelSize: 5,
			offset: 3,
		};
		const zoom = {
			strength: 0.2,
			center: { x: 0, y: 0 },
			cardSize: { width: 0, height: 0 },
		};
		applyZoomTimelineBlur(
			{ mode: "move", velocity: { x: 30, y: 40 } },
			motion as never,
			zoom as never,
		);
		expect(motion).toEqual({ velocity: { x: 30, y: 40 }, kernelSize: 21, offset: -0.55 * 50 });
		expect(zoom).toMatchObject({ strength: 0 });

		applyZoomTimelineBlur(
			{
				mode: "zoom",
				center: { x: 12, y: 34 },
				strength: 0.05,
				cardSize: { width: 1920, height: 1080 },
			},
			motion as never,
			zoom as never,
		);
		expect(motion.velocity).toEqual({ x: 0, y: 0 });
		expect(zoom).toMatchObject({
			strength: 0.05,
			center: { x: 12, y: 34 },
			cardSize: { width: 1920, height: 1080 },
		});
	});

	it("leaves the camera at rest for invalid layouts", () => {
		const camera = new ZoomTimeline({ zoomRegions: [region("a", 0, 1000)] });
		const frame = computeZoomTimelineFrame({
			timeline: camera,
			timeMs: 500,
			stageSize: { width: 0, height: 0 },
			baseMask,
		});
		expect(frame).toMatchObject({ scale: 1, x: 0, y: 0, blur: { mode: "none" } });
	});
});
