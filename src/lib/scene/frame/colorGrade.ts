import { clamp } from "@/lib/valueNormalization";
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/colorCorrection.ts,
// crates/rendering/src/composite_frame.rs (ColorGradeUniforms::from_config)

/** Color grade of the screen recording. Every value is in UI units, see `COLOR_GRADE_RANGES`. */
export interface ColorGrade {
	/** The preset the values came from, `"none"`, or `"custom"` once a value was changed by hand. */
	preset: string;
	/** Strength of the grade (0..1); scales everything but grain. */
	intensity: number;
	exposure: number;
	contrast: number;
	saturation: number;
	temperature: number;
	tint: number;
	fade: number;
	/** Teal shadows / orange highlights (negative flips the tones). */
	splitTone: number;
	vignette: number;
	grain: number;
}

type ColorGradeValues = Omit<ColorGrade, "preset">;
export type ColorGradeValueKey = keyof ColorGradeValues;

export const COLOR_GRADE_PRESET_NONE = "none";
export const COLOR_GRADE_PRESET_CUSTOM = "custom";

export const COLOR_GRADE_RANGES: Record<ColorGradeValueKey, { min: number; max: number }> = {
	intensity: { min: 0, max: 1 },
	exposure: { min: -1, max: 1 },
	contrast: { min: -1, max: 1 },
	saturation: { min: -1, max: 1 },
	temperature: { min: -1, max: 1 },
	tint: { min: -1, max: 1 },
	fade: { min: 0, max: 1 },
	splitTone: { min: -1, max: 1 },
	vignette: { min: 0, max: 1 },
	grain: { min: 0, max: 1 },
};

const IDENTITY_COLOR_GRADE_VALUES: ColorGradeValues = {
	intensity: 1,
	exposure: 0,
	contrast: 0,
	saturation: 0,
	temperature: 0,
	tint: 0,
	fade: 0,
	splitTone: 0,
	vignette: 0,
	grain: 0,
};

/** No grade: projects without a color grade render exactly as before. */
export const DEFAULT_COLOR_GRADE: ColorGrade = {
	preset: COLOR_GRADE_PRESET_NONE,
	...IDENTITY_COLOR_GRADE_VALUES,
};

export interface ColorGradePreset {
	id: string;
	label: string;
	description: string;
	values: ColorGradeValues;
	/** CSS approximation for the preset's thumbnail; vignette and grain come from `values`. */
	preview: { filter?: string; overlay?: string };
}

export const COLOR_GRADE_PRESETS: readonly ColorGradePreset[] = [
	{
		id: COLOR_GRADE_PRESET_NONE,
		label: "None",
		description: "Original colors, no grade applied.",
		values: { ...IDENTITY_COLOR_GRADE_VALUES },
		preview: {},
	},
	{
		id: "cinematic",
		label: "Cinematic",
		description: "Teal shadows and orange highlights with light grain.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			contrast: 0.12,
			saturation: 0.06,
			temperature: 0.04,
			splitTone: 0.45,
			vignette: 0.18,
			grain: 0.12,
		},
		preview: {
			filter: "contrast(1.12) saturate(1.12)",
			overlay: "linear-gradient(135deg, rgba(13, 148, 136, 0.45), rgba(251, 146, 60, 0.4))",
		},
	},
	{
		id: "golden",
		label: "Warm",
		description: "Warm golden-hour glow.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			exposure: 0.06,
			contrast: 0.06,
			saturation: 0.12,
			temperature: 0.38,
			fade: 0.04,
			vignette: 0.1,
		},
		preview: {
			filter: "sepia(0.3) saturate(1.2) contrast(1.05) brightness(1.06)",
			overlay: "linear-gradient(180deg, rgba(253, 186, 116, 0.4), rgba(251, 113, 36, 0.25))",
		},
	},
	{
		id: "frost",
		label: "Cool",
		description: "Cool, crisp tones with muted color.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			contrast: 0.08,
			saturation: -0.08,
			temperature: -0.3,
			tint: -0.04,
			fade: 0.06,
		},
		preview: {
			filter: "saturate(0.88) contrast(1.06) hue-rotate(-10deg)",
			overlay: "linear-gradient(180deg, rgba(125, 211, 252, 0.5), rgba(59, 130, 246, 0.3))",
		},
	},
	{
		id: "vivid",
		label: "Vivid",
		description: "Punchy saturation and contrast boost.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			exposure: 0.02,
			contrast: 0.14,
			saturation: 0.32,
		},
		preview: { filter: "saturate(1.45) contrast(1.14)" },
	},
	{
		id: "noir",
		label: "Noir",
		description: "High-contrast black and white with heavy grain.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			exposure: 0.04,
			contrast: 0.3,
			saturation: -1,
			fade: 0.06,
			vignette: 0.32,
			grain: 0.35,
		},
		preview: { filter: "grayscale(1) contrast(1.35) brightness(1.03)" },
	},
	{
		id: "vintage",
		label: "Vintage",
		description: "Faded warm film look with soft contrast.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			contrast: -0.06,
			saturation: -0.18,
			temperature: 0.22,
			tint: 0.08,
			fade: 0.28,
			vignette: 0.14,
			grain: 0.28,
		},
		preview: { filter: "sepia(0.5) contrast(0.92) saturate(0.8) brightness(1.05)" },
	},
	{
		id: "midnight",
		label: "Midnight",
		description: "Dark, moody teal with subdued color.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			exposure: -0.08,
			contrast: 0.16,
			saturation: -0.22,
			temperature: -0.1,
			splitTone: 0.3,
			vignette: 0.28,
			grain: 0.18,
		},
		preview: {
			filter: "brightness(0.85) contrast(1.16) saturate(0.75)",
			overlay: "linear-gradient(180deg, rgba(15, 23, 42, 0.5), rgba(19, 78, 74, 0.45))",
		},
	},
	{
		id: "dreamy",
		label: "Dreamy",
		description: "Soft, airy pastels with lifted blacks.",
		values: {
			...IDENTITY_COLOR_GRADE_VALUES,
			exposure: 0.08,
			contrast: -0.14,
			saturation: -0.04,
			temperature: 0.06,
			tint: 0.05,
			fade: 0.3,
			grain: 0.1,
		},
		preview: {
			filter: "brightness(1.1) contrast(0.85) saturate(0.95)",
			overlay:
				"linear-gradient(180deg, rgba(251, 207, 232, 0.45), rgba(196, 181, 253, 0.35))",
		},
	},
];

export function getColorGradePreset(id: string): ColorGradePreset | undefined {
	return COLOR_GRADE_PRESETS.find((preset) => preset.id === id);
}

/** The grade a preset sets. Unknown ids fall back to no grade. */
export function applyColorGradePreset(id: string): ColorGrade {
	const preset = getColorGradePreset(id) ?? COLOR_GRADE_PRESETS[0];
	return { preset: preset.id, ...preset.values };
}

/**
 * Changes one value. Strength and grain keep the preset (they scale or add to it); every other
 * value turns the grade into a custom one.
 */
export function setColorGradeValue(
	grade: ColorGrade,
	key: ColorGradeValueKey,
	value: number,
): ColorGrade {
	const { min, max } = COLOR_GRADE_RANGES[key];
	const keepsPreset = key === "intensity" || key === "grain";
	return {
		...grade,
		[key]: clamp(value, min, max),
		preset: keepsPreset ? grade.preset : COLOR_GRADE_PRESET_CUSTOM,
	};
}

/** A grade read from a project file; anything missing or invalid falls back to no grade. */
export function normalizeColorGrade(value: unknown): ColorGrade {
	if (!value || typeof value !== "object") return { ...DEFAULT_COLOR_GRADE };
	const raw = value as Partial<Record<keyof ColorGrade, unknown>>;
	const grade: ColorGrade = {
		...DEFAULT_COLOR_GRADE,
		preset:
			typeof raw.preset === "string" && raw.preset.length > 0
				? raw.preset
				: COLOR_GRADE_PRESET_CUSTOM,
	};
	for (const key of Object.keys(COLOR_GRADE_RANGES) as ColorGradeValueKey[]) {
		const candidate = raw[key];
		if (typeof candidate === "number" && Number.isFinite(candidate)) {
			const { min, max } = COLOR_GRADE_RANGES[key];
			grade[key] = clamp(candidate, min, max);
		}
	}
	return grade;
}

/** Shader inputs of a grade, see `colorGradePass.ts`. */
export interface ColorGradeUniforms {
	/** Exposure in stops, contrast, saturation, temperature. */
	adjustA: [number, number, number, number];
	/** Tint, fade, split tone, vignette. */
	adjustB: [number, number, number, number];
	grain: number;
}

const ACTIVE_EPSILON = 1e-4;

/**
 * What the shader gets for a grade, or null when the grade changes nothing (no filter pass then).
 * Strength scales every adjustment except grain, as in Cap.
 */
export function getColorGradeUniforms(
	grade: ColorGrade | null | undefined,
): ColorGradeUniforms | null {
	if (!grade) return null;
	const intensity = clamp(grade.intensity, 0, 1);
	const scaled = (value: number, min: number) => clamp(value, min, 1) * intensity;
	const adjustA: ColorGradeUniforms["adjustA"] = [
		scaled(grade.exposure, -1) * 1.5,
		scaled(grade.contrast, -1),
		scaled(grade.saturation, -1),
		scaled(grade.temperature, -1),
	];
	const adjustB: ColorGradeUniforms["adjustB"] = [
		scaled(grade.tint, -1),
		scaled(grade.fade, 0),
		scaled(grade.splitTone, -1),
		scaled(grade.vignette, 0),
	];
	const grain = clamp(grade.grain, 0, 1);
	const active = [...adjustA, ...adjustB, grain].some(
		(value) => Math.abs(value) > ACTIVE_EPSILON,
	);
	return active ? { adjustA, adjustB, grain } : null;
}

export function isColorGradeActive(grade: ColorGrade | null | undefined): boolean {
	return getColorGradeUniforms(grade) !== null;
}

/** Grain refreshes at a fixed rate, so preview and export at any frame rate show the same grain. */
const COLOR_GRADE_GRAIN_RATE_HZ = 30;
const GRAIN_SEED_PERIOD = 600;
/**
 * Shifts the seed steps off the frame times of common frame rates (24-120 fps), whose frames
 * would otherwise land exactly on a step and get either seed from float rounding.
 */
const GRAIN_SEED_PHASE = 0.37;

/** Deterministic per-frame grain seed for a timeline time. */
export function getColorGradeGrainSeed(timeMs: number): number {
	if (!Number.isFinite(timeMs) || timeMs <= 0) return 0;
	const step = Math.floor((timeMs * COLOR_GRADE_GRAIN_RATE_HZ) / 1000 + GRAIN_SEED_PHASE);
	return step % GRAIN_SEED_PERIOD;
}

/**
 * Grain cells per output pixel: one cell per pixel on a 1080p frame's short side, so the
 * grain has the same size relative to the frame in the preview and at every export size.
 */
const COLOR_GRADE_GRAIN_REFERENCE_PX = 1080;

export function getColorGradeGrainCellScale(width: number, height: number): number {
	const shortSide = Math.min(width, height);
	return shortSide > 0 ? COLOR_GRADE_GRAIN_REFERENCE_PX / shortSide : 1;
}

function smoothstep(edge0: number, edge1: number, x: number) {
	const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

function luma(r: number, g: number, b: number) {
	return 0.2126 * clamp(r, 0, 1) + 0.7152 * clamp(g, 0, 1) + 0.0722 * clamp(b, 0, 1);
}

/**
 * CPU reference of the shader, used by the tests to pin the math down.
 * Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/shaders/color-grade.wgsl
 *
 * @param rgb - Straight (not premultiplied) color, 0..1.
 * @param frameUv - Position in the output frame, 0..1 (vignette).
 * @param noise - The grain hash at this pixel, 0..1.
 */
export function gradeColor(
	rgb: readonly [number, number, number],
	uniforms: ColorGradeUniforms,
	frameUv: readonly [number, number] = [0.5, 0.5],
	noise = 0.5,
): [number, number, number] {
	const [exposure, contrast, saturation, temperature] = uniforms.adjustA;
	const [tint, fade, splitTone, vignette] = uniforms.adjustB;
	const gain = 2 ** exposure;
	let r = rgb[0] * gain * (1 + 0.1 * temperature + 0.04 * tint);
	let g = rgb[1] * gain * (1 - 0.07 * tint);
	let b = rgb[2] * gain * (1 - 0.1 * temperature + 0.04 * tint);

	r = (r - 0.5) * (1 + contrast) + 0.5;
	g = (g - 0.5) * (1 + contrast) + 0.5;
	b = (b - 0.5) * (1 + contrast) + 0.5;

	const y = luma(r, g, b);
	const mix = 1 + saturation;
	r = y + (r - y) * mix;
	g = y + (g - y) * mix;
	b = y + (b - y) * mix;

	const shadow = 1 - smoothstep(0.2, 0.65, y);
	const highlight = smoothstep(0.35, 0.8, y);
	r += splitTone * (shadow * -0.06 + highlight * 0.08);
	g += splitTone * (shadow * 0.02 + highlight * 0.02);
	b += splitTone * (shadow * 0.08 + highlight * -0.06);

	r = r * (1 - 0.18 * fade) + 0.09 * fade;
	g = g * (1 - 0.18 * fade) + 0.09 * fade;
	b = b * (1 - 0.18 * fade) + 0.09 * fade;

	if (vignette > 0) {
		const dx = (frameUv[0] - 0.5) * 2;
		const dy = (frameUv[1] - 0.5) * 2;
		const darken = 1 - vignette * 0.65 * smoothstep(0.5, 1.5, Math.hypot(dx, dy));
		r *= darken;
		g *= darken;
		b *= darken;
	}

	if (uniforms.grain > 0) {
		const gradedLuma = luma(r, g, b);
		const response = 0.25 + 0.75 * (1 - Math.abs(2 * gradedLuma - 1));
		const offset = (noise - 0.5) * uniforms.grain * 0.35 * response;
		r += offset;
		g += offset;
		b += offset;
	}

	return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)];
}
