import { describe, expect, it } from "vitest";
import { getFrameBorderPx, getSceneEffectMetrics } from "./sceneEffects";

describe("getSceneEffectMetrics", () => {
	it("keeps blur proportional between preview and export widths", () => {
		const preview = getSceneEffectMetrics({
			viewportWidth: 640,
			backgroundBlur: 8,
			shadowIntensity: 0,
		});
		const exportFrame = getSceneEffectMetrics({
			viewportWidth: 1920,
			backgroundBlur: 8,
			shadowIntensity: 0,
		});

		expect(preview.backgroundBlurPx).toBe(8);
		expect(exportFrame.backgroundBlurPx).toBe(24);
		expect(exportFrame.backgroundBlurPx / 1920).toBe(preview.backgroundBlurPx / 640);
	});

	it("uses the same proportional shadow recipe at every width", () => {
		const preview = getSceneEffectMetrics({
			viewportWidth: 640,
			backgroundBlur: 0,
			shadowIntensity: 1,
		});
		const exportFrame = getSceneEffectMetrics({
			viewportWidth: 1280,
			backgroundBlur: 0,
			shadowIntensity: 1,
		});

		expect(preview.shadowFilter).toContain("12px 48px");
		expect(exportFrame.shadowFilter).toContain("24px 96px");
	});

	it("disables negative effect values", () => {
		const metrics = getSceneEffectMetrics({
			viewportWidth: 640,
			backgroundBlur: -4,
			shadowIntensity: -1,
		});

		expect(metrics.backgroundBlurPx).toBe(0);
		expect(metrics.backgroundOverscanPx).toBe(0);
		expect(metrics.shadowFilter).toBe("none");
	});
});

describe("shadow detail", () => {
	it("reproduces the plain slider exactly at the default detail", () => {
		for (const viewportWidth of [640, 1173, 1920, 3440]) {
			for (const shadowIntensity of [0.12, 0.35, 0.67, 1]) {
				const plain = getSceneEffectMetrics({
					viewportWidth,
					backgroundBlur: 0,
					shadowIntensity,
				});
				const detailed = getSceneEffectMetrics({
					viewportWidth,
					backgroundBlur: 0,
					shadowIntensity,
					shadowDetail: { size: 1, opacity: 1, blur: 1 },
				});
				// The recipe the slider used before shadow detail existed.
				const scale = viewportWidth / 640;
				const before = [
					[12, 48, 0.7],
					[4, 16, 0.5],
					[2, 8, 0.3],
				]
					.map(
						([offsetY, blur, alpha]) =>
							`drop-shadow(0 ${offsetY * shadowIntensity * scale}px ${blur * shadowIntensity * scale}px rgba(0,0,0,${alpha * shadowIntensity}))`,
					)
					.join(" ");

				expect(detailed.shadowFilter).toBe(before);
				expect(plain.shadowFilter).toBe(before);
			}
		}
	});

	it("scales drop and spread with size, softness with blur and darkness with opacity", () => {
		const metrics = getSceneEffectMetrics({
			viewportWidth: 640,
			backgroundBlur: 0,
			shadowIntensity: 1,
			shadowDetail: { size: 2, opacity: 0.5, blur: 0.5 },
		});

		expect(metrics.shadowFilter).toContain("drop-shadow(0 24px 48px rgba(0,0,0,0.35))");
		expect(metrics.shadowFilter).toContain("drop-shadow(0 4px 8px rgba(0,0,0,0.15))");
	});
});

describe("getFrameBorderPx", () => {
	const border = { enabled: true, width: 2, color: "#FFFFFF", opacity: 0.8 };

	it("keeps the border proportional between preview and export widths", () => {
		expect(getFrameBorderPx(border, 640)).toBe(2);
		expect(getFrameBorderPx(border, 1920)).toBe(6);
	});

	it("is zero when the border is off or invisible", () => {
		expect(getFrameBorderPx(undefined, 1920)).toBe(0);
		expect(getFrameBorderPx({ ...border, enabled: false }, 1920)).toBe(0);
		expect(getFrameBorderPx({ ...border, opacity: 0 }, 1920)).toBe(0);
	});
});
