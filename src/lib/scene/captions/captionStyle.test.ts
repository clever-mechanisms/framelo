import { describe, expect, it } from "vitest";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import {
	applyCaptionStylePreset,
	CAPTION_ACTIVE_SCALE,
	CAPTION_STYLE_PRESETS,
	captionHexToRgba,
	getCaptionScaledStrokeWidth,
	getCaptionShadowMetrics,
	getCaptionTextShadowCss,
	getCaptionWordPillMetrics,
	getCaptionWordVisualState,
	matchCaptionStylePreset,
} from "./captionStyle";

describe("caption style presets", () => {
	it("ships 6 distinct presets that apply cleanly and match back uniquely", () => {
		expect(CAPTION_STYLE_PRESETS.map((preset) => preset.id)).toEqual([
			"cleanBox",
			"boldSocial",
			"minimalShadow",
			"glassPill",
			"cinema",
			"karaoke",
		]);
		expect(matchCaptionStylePreset(DEFAULT_AUTO_CAPTION_SETTINGS)).toBeNull();

		const base = {
			...DEFAULT_AUTO_CAPTION_SETTINGS,
			enabled: true,
			language: "de",
			fontFamily: "Georgia, serif",
			verticalPosition: "top" as const,
			bottomOffset: 12,
			maxRows: 2,
			maxWidth: 75,
		};

		for (const preset of CAPTION_STYLE_PRESETS) {
			const applied = applyCaptionStylePreset(base, preset.id);
			expect(applied.enabled).toBe(true);
			expect(applied.language).toBe("de");
			expect(applied.fontFamily).toBe("Georgia, serif");
			expect(applied.verticalPosition).toBe("top");
			expect(applied.bottomOffset).toBe(12);
			expect(applied.maxRows).toBe(2);
			expect(applied.maxWidth).toBe(75);
			expect(matchCaptionStylePreset(applied)).toBe(preset.id);

			// Modifying a core visual field unmatches the preset.
			const modified = { ...applied, textColor: "#123456" };
			expect(matchCaptionStylePreset(modified)).toBeNull();
		}
	});

	it("returns original settings for an unknown preset id", () => {
		const result = applyCaptionStylePreset(
			DEFAULT_AUTO_CAPTION_SETTINGS,
			"nonexistent" as never,
		);
		expect(result).toBe(DEFAULT_AUTO_CAPTION_SETTINGS);
	});
});

describe("getCaptionWordVisualState", () => {
	const base = {
		textColor: "#FFFFFF",
		inactiveTextColor: "#A3A3A3",
		activeTextColor: "#FFE066",
		highlightColor: "#6366F1",
	};

	it("keeps uniform styling when highlightMode is none", () => {
		for (const state of ["spoken", "active", "upcoming"] as const) {
			expect(getCaptionWordVisualState({ ...base, highlightMode: "none" }, state)).toEqual({
				isActive: false,
				isInactive: false,
				color: "#FFFFFF",
				opacity: 1,
				scale: 1,
				pillBackgroundColor: null,
			});
		}
	});

	it("highlights active word in activeTextColor and softens others in color mode using textColor", () => {
		const active = getCaptionWordVisualState({ ...base, highlightMode: "color" }, "active");
		const spoken = getCaptionWordVisualState({ ...base, highlightMode: "color" }, "spoken");
		const upcoming = getCaptionWordVisualState({ ...base, highlightMode: "color" }, "upcoming");

		expect(active).toMatchObject({
			isActive: true,
			isInactive: false,
			color: "#FFE066",
			opacity: 1,
			scale: 1,
			pillBackgroundColor: null,
		});
		expect(spoken).toMatchObject({
			isActive: false,
			isInactive: true,
			color: "#FFFFFF",
		});
		expect(upcoming).toMatchObject({
			isActive: false,
			isInactive: true,
			color: "#FFFFFF",
		});
		expect(spoken.opacity).toBeLessThan(active.opacity);
		expect(upcoming.opacity).toBeLessThan(spoken.opacity);
	});

	it("updates non-active word color in color mode when textColor changes while active keeps activeTextColor", () => {
		const custom = { ...base, highlightMode: "color" as const, textColor: "#22C55E" };
		expect(getCaptionWordVisualState(custom, "active").color).toBe("#FFE066");
		expect(getCaptionWordVisualState(custom, "spoken").color).toBe("#22C55E");
		expect(getCaptionWordVisualState(custom, "upcoming").color).toBe("#22C55E");
	});

	it("applies a pill fill only to the active word in pill mode", () => {
		const active = getCaptionWordVisualState({ ...base, highlightMode: "pill" }, "active");
		const spoken = getCaptionWordVisualState({ ...base, highlightMode: "pill" }, "spoken");
		const upcoming = getCaptionWordVisualState({ ...base, highlightMode: "pill" }, "upcoming");

		expect(active).toEqual({
			isActive: true,
			isInactive: false,
			color: "#FFE066",
			opacity: 1,
			scale: 1,
			pillBackgroundColor: "#6366F1",
		});
		expect(spoken.pillBackgroundColor).toBeNull();
		expect(spoken.color).toBe("#FFFFFF");
		expect(upcoming.pillBackgroundColor).toBeNull();
	});

	it("scales the active word cleanly in scale mode", () => {
		const active = getCaptionWordVisualState({ ...base, highlightMode: "scale" }, "active");
		const spoken = getCaptionWordVisualState({ ...base, highlightMode: "scale" }, "spoken");

		expect(active).toEqual({
			isActive: true,
			isInactive: false,
			color: "#FFE066",
			opacity: 1,
			scale: CAPTION_ACTIVE_SCALE,
			pillBackgroundColor: null,
		});
		expect(spoken.scale).toBe(1);
		expect(spoken.color).toBe("#FFFFFF");
	});
});

describe("caption styling helpers", () => {
	it("converts hex colors to rgba strings safely", () => {
		expect(captionHexToRgba("#111827", 0.65)).toBe("rgba(17, 24, 39, 0.65)");
		expect(captionHexToRgba("#fff", 0.5)).toBe("rgba(255, 255, 255, 0.5)");
		expect(captionHexToRgba("invalid", 0.8)).toBe("rgba(0, 0, 0, 0.8)");
	});

	it("scales stroke, shadow and pill metrics proportionally with font size", () => {
		expect(getCaptionScaledStrokeWidth(0, 30)).toBe(0);
		expect(getCaptionScaledStrokeWidth(3, 30)).toBeCloseTo(3);
		expect(getCaptionScaledStrokeWidth(3, 60)).toBeCloseTo(6);

		const shadow = getCaptionShadowMetrics(30);
		expect(shadow.blur).toBeGreaterThan(0);
		expect(getCaptionTextShadowCss(30)).toContain("rgba(0, 0, 0");

		const pill = getCaptionWordPillMetrics(30);
		expect(pill.padX).toBeGreaterThan(0);
		expect(pill.radius).toBeGreaterThan(0);
	});
});
