// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/project/src/configuration.rs
// (BorderConfiguration, ShadowConfiguration), adapted to Framelo's layered drop shadow.

import { clamp, isFiniteNumber, normalizeHexColor } from "@/lib/valueNormalization";

/** A border around the framed recording, drawn outside its rounded or squircle edge. */
export interface FrameBorderSettings {
	enabled: boolean;
	/** Thickness in scene-effect pixels: pixels at a 640 px wide scene (see `sceneEffects.ts`). */
	width: number;
	/** `#RRGGBB`. */
	color: string;
	/** 0 to 1. */
	opacity: number;
}

/**
 * Detail over the simple Shadow slider. Each value multiplies the slider's shadow recipe,
 * so 1 everywhere reproduces the slider exactly.
 */
export interface FrameShadowDetail {
	/** How far the shadow reaches: scales its drop and its spread together. */
	size: number;
	/** How dark the shadow is. */
	opacity: number;
	/** How soft the shadow edge is. */
	blur: number;
}

export const FRAME_BORDER_WIDTH_MIN = 0.5;
export const FRAME_BORDER_WIDTH_MAX = 10;
export const FRAME_SHADOW_DETAIL_MAX = 2;

export const DEFAULT_FRAME_BORDER: FrameBorderSettings = {
	enabled: false,
	width: 2,
	color: "#FFFFFF",
	opacity: 0.8,
};

export const DEFAULT_FRAME_SHADOW: FrameShadowDetail = {
	size: 1,
	opacity: 1,
	blur: 1,
};

/** Projects saved before borders existed have no border; anything malformed falls back field by field. */
export function normalizeFrameBorder(value: unknown): FrameBorderSettings {
	const candidate = (value && typeof value === "object" ? value : {}) as Partial<
		Record<keyof FrameBorderSettings, unknown>
	>;
	return {
		enabled:
			typeof candidate.enabled === "boolean"
				? candidate.enabled
				: DEFAULT_FRAME_BORDER.enabled,
		width: isFiniteNumber(candidate.width)
			? clamp(candidate.width, FRAME_BORDER_WIDTH_MIN, FRAME_BORDER_WIDTH_MAX)
			: DEFAULT_FRAME_BORDER.width,
		color: normalizeHexColor(candidate.color, DEFAULT_FRAME_BORDER.color),
		opacity: isFiniteNumber(candidate.opacity)
			? clamp(candidate.opacity, 0, 1)
			: DEFAULT_FRAME_BORDER.opacity,
	};
}

/** Projects saved before shadow detail existed get the plain slider look. */
export function normalizeFrameShadow(value: unknown): FrameShadowDetail {
	const candidate = (value && typeof value === "object" ? value : {}) as Partial<
		Record<keyof FrameShadowDetail, unknown>
	>;
	const read = (key: keyof FrameShadowDetail) => {
		const raw = candidate[key];
		return isFiniteNumber(raw)
			? clamp(raw, 0, FRAME_SHADOW_DETAIL_MAX)
			: DEFAULT_FRAME_SHADOW[key];
	};
	return { size: read("size"), opacity: read("opacity"), blur: read("blur") };
}

export function isFrameBorderVisible(border: FrameBorderSettings | null | undefined): boolean {
	return Boolean(border?.enabled && border.width > 0 && border.opacity > 0);
}

/** `#RRGGBB` as the 0xRRGGBB number Pixi fills take. */
export function getFrameBorderColorNumber(border: FrameBorderSettings): number {
	return Number.parseInt(
		normalizeHexColor(border.color, DEFAULT_FRAME_BORDER.color).slice(1),
		16,
	);
}

/** Border swatches in the Look tab: neutrals first, then the accent colors used elsewhere. */
export const FRAME_BORDER_COLOR_OPTIONS = [
	"#FFFFFF",
	"#9CA3AF",
	"#000000",
	"#2563EB",
	"#EF4444",
	"#F59E0B",
	"#22C55E",
	"#A855F7",
] as const;
