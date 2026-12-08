import { describe, expect, it } from "vitest";
import {
	applyShadowLayerDetail,
	getWebcamShadowFilter,
	getWebcamShadowStrength,
	VIDEO_SHADOW_LAYER_PROFILES,
	WEBCAM_SHADOW_LAYER_PROFILES,
} from "./shadowProfile";

describe("applyShadowLayerDetail", () => {
	it("keeps the frame shadow recipe at the default detail", () => {
		expect(applyShadowLayerDetail(VIDEO_SHADOW_LAYER_PROFILES, undefined)).toBe(
			VIDEO_SHADOW_LAYER_PROFILES,
		);
		expect(
			applyShadowLayerDetail(VIDEO_SHADOW_LAYER_PROFILES, { size: 1, opacity: 1, blur: 1 }),
		).toEqual(VIDEO_SHADOW_LAYER_PROFILES);
	});

	it("applies size to drop and blur, blur to softness, and caps the layer alpha", () => {
		const [first] = applyShadowLayerDetail(VIDEO_SHADOW_LAYER_PROFILES, {
			size: 1.5,
			opacity: 2,
			blur: 0.5,
		});

		expect(first).toEqual({ offsetScale: 18, alphaScale: 1, blurScale: 36 });
	});
});

describe("getWebcamShadowStrength", () => {
	it("doubles the webcam shadow response and clamps it", () => {
		expect(getWebcamShadowStrength(0)).toBe(0);
		expect(getWebcamShadowStrength(0.25)).toBe(0.5);
		expect(getWebcamShadowStrength(0.5)).toBe(1);
		expect(getWebcamShadowStrength(1)).toBe(1);
	});

	it("adds a tighter contact shadow so strength also increases density", () => {
		expect(WEBCAM_SHADOW_LAYER_PROFILES).toHaveLength(2);
		expect(getWebcamShadowFilter(100, 0)).toBe("none");
		const filter = getWebcamShadowFilter(100, 0.5);
		expect(filter.match(/drop-shadow/g)).toHaveLength(2);
		expect(filter).toContain("rgba(0, 0, 0, 0.9)");
		expect(filter).toContain("rgba(0, 0, 0, 0.8)");
	});
});
