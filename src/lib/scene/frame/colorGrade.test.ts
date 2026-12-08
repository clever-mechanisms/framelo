import { describe, expect, it } from "vitest";
import {
	applyColorGradePreset,
	COLOR_GRADE_PRESET_CUSTOM,
	COLOR_GRADE_PRESETS,
	type ColorGradeUniforms,
	DEFAULT_COLOR_GRADE,
	getColorGradeGrainCellScale,
	getColorGradeGrainSeed,
	getColorGradeUniforms,
	gradeColor,
	isColorGradeActive,
	normalizeColorGrade,
	setColorGradeValue,
} from "./colorGrade";

const ZERO_UNIFORMS: ColorGradeUniforms = {
	adjustA: [0, 0, 0, 0],
	adjustB: [0, 0, 0, 0],
	grain: 0,
};

function uniforms(overrides: Partial<ColorGradeUniforms>): ColorGradeUniforms {
	return { ...ZERO_UNIFORMS, ...overrides };
}

describe("color grade model", () => {
	it("treats the default grade as no grade", () => {
		expect(getColorGradeUniforms(DEFAULT_COLOR_GRADE)).toBeNull();
		expect(isColorGradeActive(DEFAULT_COLOR_GRADE)).toBe(false);
		expect(isColorGradeActive(undefined)).toBe(false);
		expect(isColorGradeActive(applyColorGradePreset("none"))).toBe(false);
	});

	it("activates every preset except None", () => {
		for (const preset of COLOR_GRADE_PRESETS) {
			expect(isColorGradeActive(applyColorGradePreset(preset.id))).toBe(preset.id !== "none");
		}
	});

	it("scales adjustments by strength but leaves grain alone, as Cap does", () => {
		const grade = { ...applyColorGradePreset("noir"), intensity: 0.5 };
		const result = getColorGradeUniforms(grade);
		expect(result?.adjustA[0]).toBeCloseTo(0.04 * 1.5 * 0.5);
		expect(result?.adjustA[2]).toBeCloseTo(-0.5);
		expect(result?.adjustB[3]).toBeCloseTo(0.32 * 0.5);
		expect(result?.grain).toBeCloseTo(0.35);

		// Zero strength turns a grade without grain off entirely.
		expect(
			getColorGradeUniforms({ ...applyColorGradePreset("vivid"), intensity: 0 }),
		).toBeNull();
		// Grain alone still needs the pass.
		expect(
			getColorGradeUniforms({ ...DEFAULT_COLOR_GRADE, grain: 0.2, intensity: 0 })?.grain,
		).toBe(0.2);
	});

	it("applies presets and falls back to no grade for unknown ids", () => {
		const cinematic = applyColorGradePreset("cinematic");
		expect(cinematic.preset).toBe("cinematic");
		expect(cinematic.splitTone).toBe(0.45);
		expect(applyColorGradePreset("does-not-exist")).toEqual(DEFAULT_COLOR_GRADE);
	});

	it("marks hand-edited grades as custom, except strength and grain", () => {
		const warm = applyColorGradePreset("golden");
		expect(setColorGradeValue(warm, "contrast", 0.5)).toMatchObject({
			preset: COLOR_GRADE_PRESET_CUSTOM,
			contrast: 0.5,
		});
		expect(setColorGradeValue(warm, "intensity", 0.4)).toMatchObject({
			preset: "golden",
			intensity: 0.4,
		});
		expect(setColorGradeValue(warm, "grain", 0.3).preset).toBe("golden");
		expect(setColorGradeValue(warm, "fade", -1).fade).toBe(0);
		expect(setColorGradeValue(warm, "exposure", 4).exposure).toBe(1);
	});
});

describe("normalizeColorGrade", () => {
	it("gives old projects without a grade the neutral default", () => {
		expect(normalizeColorGrade(undefined)).toEqual(DEFAULT_COLOR_GRADE);
		expect(normalizeColorGrade(null)).toEqual(DEFAULT_COLOR_GRADE);
		expect(normalizeColorGrade("cinematic")).toEqual(DEFAULT_COLOR_GRADE);
	});

	it("keeps saved values, clamps them and drops invalid ones", () => {
		const grade = normalizeColorGrade({
			preset: "custom",
			exposure: 0.25,
			contrast: 9,
			saturation: Number.NaN,
			vignette: -2,
			grain: "lots",
		});
		expect(grade).toEqual({
			...DEFAULT_COLOR_GRADE,
			preset: "custom",
			exposure: 0.25,
			contrast: 1,
			vignette: 0,
		});
	});

	it("round-trips every preset", () => {
		for (const preset of COLOR_GRADE_PRESETS) {
			const grade = applyColorGradePreset(preset.id);
			expect(normalizeColorGrade(JSON.parse(JSON.stringify(grade)))).toEqual(grade);
		}
	});
});

describe("gradeColor (shader reference)", () => {
	it("is the identity for zero adjustments", () => {
		const [r, g, b] = gradeColor([0.2, 0.5, 0.9], ZERO_UNIFORMS, [0, 0]);
		expect(r).toBeCloseTo(0.2);
		expect(g).toBeCloseTo(0.5);
		expect(b).toBeCloseTo(0.9);
	});

	it("doubles light per stop of exposure", () => {
		const [r] = gradeColor([0.2, 0.2, 0.2], uniforms({ adjustA: [1, 0, 0, 0] }));
		expect(r).toBeCloseTo(0.4);
	});

	it("turns the image gray at -100% saturation", () => {
		const [r, g, b] = gradeColor([0.9, 0.3, 0.1], uniforms({ adjustA: [0, 0, -1, 0] }));
		expect(r).toBeCloseTo(g);
		expect(g).toBeCloseTo(b);
	});

	it("warms with positive temperature and keeps black black", () => {
		const warm = uniforms({ adjustA: [0, 0, 0, 1] });
		const [r, , b] = gradeColor([0.5, 0.5, 0.5], warm);
		expect(r).toBeGreaterThan(0.5);
		expect(b).toBeLessThan(0.5);
		expect(gradeColor([0, 0, 0], warm)).toEqual([0, 0, 0]);
	});

	it("lifts blacks with fade", () => {
		const [r] = gradeColor([0, 0, 0], uniforms({ adjustB: [0, 1, 0, 0] }));
		expect(r).toBeCloseTo(0.09);
	});

	it("darkens the corners, not the center, with vignette", () => {
		const vignette = uniforms({ adjustB: [0, 0, 0, 1] });
		expect(gradeColor([0.5, 0.5, 0.5], vignette, [0.5, 0.5])[0]).toBeCloseTo(0.5);
		expect(gradeColor([0.5, 0.5, 0.5], vignette, [0, 0])[0]).toBeLessThan(0.4);
	});

	it("adds grain that is strongest in the midtones and neutral at mid noise", () => {
		const grain = uniforms({ grain: 1 });
		expect(gradeColor([0.5, 0.5, 0.5], grain, [0.5, 0.5], 0.5)[0]).toBeCloseTo(0.5);
		const midtone = gradeColor([0.5, 0.5, 0.5], grain, [0.5, 0.5], 1)[0] - 0.5;
		const shadow = gradeColor([0.05, 0.05, 0.05], grain, [0.5, 0.5], 1)[0] - 0.05;
		expect(midtone).toBeGreaterThan(shadow);
		expect(shadow).toBeGreaterThan(0);
	});

	it("keeps output in range", () => {
		const extreme = uniforms({ adjustA: [1.5, 1, 1, 1], adjustB: [1, 0, 1, 0], grain: 1 });
		for (const value of gradeColor([1, 0.95, 0.9], extreme, [0, 1], 1)) {
			expect(value).toBeGreaterThanOrEqual(0);
			expect(value).toBeLessThanOrEqual(1);
		}
	});
});

describe("grain timing and size", () => {
	it("changes the seed 30 times a second, deterministically", () => {
		expect(getColorGradeGrainSeed(0)).toBe(0);
		expect(getColorGradeGrainSeed(20)).toBe(0);
		expect(getColorGradeGrainSeed(22)).toBe(1);
		expect(getColorGradeGrainSeed(1000)).toBe(30);
		expect(getColorGradeGrainSeed(1000)).toBe(getColorGradeGrainSeed(1000));
		// 60 fps export frames pair up on the 30 Hz steps.
		expect(getColorGradeGrainSeed(1000 / 60)).toBe(getColorGradeGrainSeed(0));
		expect(getColorGradeGrainSeed(2000 / 60)).toBe(getColorGradeGrainSeed(3000 / 60));
		expect(getColorGradeGrainSeed(20_000)).toBe(0);
		expect(getColorGradeGrainSeed(-5)).toBe(0);
		expect(getColorGradeGrainSeed(Number.NaN)).toBe(0);
	});

	it.each([
		24, 25, 30, 50, 60, 120,
	])("keeps %i fps frame times away from seed steps, so float rounding never picks the seed", (fps) => {
		for (let frame = 0; frame < 2000; frame++) {
			const timeMs = (frame * 1000) / fps;
			expect(getColorGradeGrainSeed(timeMs - 0.5)).toBe(getColorGradeGrainSeed(timeMs + 0.5));
		}
	});

	it("sizes grain cells relative to the frame's short side", () => {
		expect(getColorGradeGrainCellScale(1920, 1080)).toBe(1);
		expect(getColorGradeGrainCellScale(3840, 2160)).toBe(0.5);
		expect(getColorGradeGrainCellScale(1080, 1920)).toBe(1);
		expect(getColorGradeGrainCellScale(960, 540)).toBe(2);
		expect(getColorGradeGrainCellScale(0, 0)).toBe(1);
	});
});
