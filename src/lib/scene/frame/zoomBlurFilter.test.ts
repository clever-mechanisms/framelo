import { describe, expect, it } from "vitest";
import { getZoomBlurRay, MAX_ZOOM_RAY_UV } from "./zoomBlurFilter";

const card = { width: 1920, height: 1080 };
const center = { x: 960, y: 540 };

function lengthUv(ray: { x: number; y: number }) {
	return Math.hypot(ray.x / card.width, ray.y / card.height);
}

describe("getZoomBlurRay", () => {
	it("is Pixi's uncapped (center - point) * strength without a card size", () => {
		expect(getZoomBlurRay({ x: 0, y: 0 }, center, 0.5)).toEqual({ x: 480, y: 270 });
		expect(getZoomBlurRay({ x: 0, y: 0 }, center, 0.5, { width: 0, height: 0 })).toEqual({
			x: 480,
			y: 270,
		});
	});

	it("leaves rays under Cap's cap unchanged", () => {
		// 0.25 card UV from the center at strength 0.2: a 0.05 UV ray.
		const ray = getZoomBlurRay({ x: 480, y: 540 }, center, 0.2, card);
		expect(ray.x).toBeCloseTo(96, 9);
		expect(ray.y).toBeCloseTo(0, 9);
	});

	it("caps every ray at 0.10 of the card (Cap's MAX_ZOOM_RAY_UV), toward the center", () => {
		expect(MAX_ZOOM_RAY_UV).toBe(0.1);
		for (const strength of [0.12, 0.25, 0.5, 2]) {
			for (const point of [
				{ x: 0, y: 0 },
				{ x: 1920, y: 1080 },
				{ x: 0, y: 540 },
				{ x: 960, y: 1080 },
				{ x: 1500, y: 100 },
			]) {
				const ray = getZoomBlurRay(point, center, strength, card);
				const uncapped = getZoomBlurRay(point, center, strength);
				expect(lengthUv(ray)).toBeLessThanOrEqual(MAX_ZOOM_RAY_UV + 1e-12);
				expect(lengthUv(ray)).toBeCloseTo(Math.min(lengthUv(uncapped), MAX_ZOOM_RAY_UV), 9);
				expect(ray.x * uncapped.y - ray.y * uncapped.x).toBeCloseTo(0, 6);
			}
		}
		// In card UV, so the cap is 192 px across a 1920 px card and 108 px down a 1080 px one.
		expect(getZoomBlurRay({ x: 0, y: 540 }, center, 0.5, card).x).toBeCloseTo(192, 9);
		expect(getZoomBlurRay({ x: 960, y: 1080 }, center, 0.5, card).y).toBeCloseTo(-108, 9);
	});

	it("caps the strength at 1 like Cap's min(zoom_amount, 1) and has no ray at the center", () => {
		const point = { x: 900, y: 540 };
		expect(getZoomBlurRay(point, center, 3, card)).toEqual(
			getZoomBlurRay(point, center, 1, card),
		);
		expect(getZoomBlurRay(center, center, 0.5, card)).toEqual({ x: 0, y: 0 });
	});
});
