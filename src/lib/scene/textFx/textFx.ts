import type { AnnotationRegion, AnnotationTextStyle } from "@/lib/scene/model/annotations";
import { getDefaultAnnotationFontFamily } from "@/lib/scene/model/annotations";
import {
	type AnnotationTextFx,
	TEXT_BACKGROUND_SHAPES,
	type TextBackgroundShape,
} from "@/lib/scene/model/textFxTypes";
import { clampedOr } from "@/lib/valueNormalization";
import { isTextAnimation, type TextAnimation } from "./textAnimation";

export { type AnnotationTextFx, TEXT_BACKGROUND_SHAPES, type TextBackgroundShape };

/** Cap's 0.15 s edges; Framelo's original 1.4 line height. */
export const DEFAULT_TEXT_FX: AnnotationTextFx = {
	animationIn: "none",
	animationOut: "none",
	animationInDuration: 0.15,
	animationOutDuration: 0.15,
	uppercase: false,
	letterSpacing: 0,
	lineHeight: 1.4,
	fontWeight: null,
	shadow: 0,
	glow: 0,
	strokeWidth: 0,
	strokeColor: "#000000",
	gradientColor: null,
	backgroundShape: "line",
};

const TEXT_FX_LIMITS = {
	duration: { min: 0, max: 5 },
	letterSpacing: { min: -24, max: 240 },
	lineHeight: { min: 0.5, max: 3 },
	strokeWidth: { min: 0, max: 40 },
	fontWeight: { min: 100, max: 900 },
} as const;

function colorOr<T extends string | null>(value: unknown, fallback: T): string | T {
	return typeof value === "string" && value.trim() !== "" ? value : fallback;
}

/** True when the fx draw exactly like an annotation without them. */
export function isNeutralTextFx(fx: AnnotationTextFx): boolean {
	return (
		fx.animationIn === "none" &&
		fx.animationOut === "none" &&
		!fx.uppercase &&
		fx.letterSpacing === 0 &&
		fx.lineHeight === DEFAULT_TEXT_FX.lineHeight &&
		fx.fontWeight === null &&
		fx.shadow === 0 &&
		fx.glow === 0 &&
		fx.strokeWidth === 0 &&
		fx.gradientColor === null &&
		fx.backgroundShape === "line"
	);
}

/**
 * Rebuild text fx from untrusted project data. Unknown values fall back to the
 * defaults; fx that would draw like plain text are dropped (`undefined`), so
 * the original renderer stays in charge of plain text.
 */
export function normalizeAnnotationTextFx(raw: unknown): AnnotationTextFx | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const value = raw as Partial<Record<keyof AnnotationTextFx, unknown>>;
	const { duration, letterSpacing, lineHeight, strokeWidth, fontWeight } = TEXT_FX_LIMITS;
	const fx: AnnotationTextFx = {
		animationIn: isTextAnimation(value.animationIn)
			? value.animationIn
			: DEFAULT_TEXT_FX.animationIn,
		animationOut: isTextAnimation(value.animationOut)
			? value.animationOut
			: DEFAULT_TEXT_FX.animationOut,
		animationInDuration: clampedOr(
			value.animationInDuration,
			duration.min,
			duration.max,
			DEFAULT_TEXT_FX.animationInDuration,
		),
		animationOutDuration: clampedOr(
			value.animationOutDuration,
			duration.min,
			duration.max,
			DEFAULT_TEXT_FX.animationOutDuration,
		),
		uppercase: value.uppercase === true,
		letterSpacing: clampedOr(value.letterSpacing, letterSpacing.min, letterSpacing.max, 0),
		lineHeight: clampedOr(
			value.lineHeight,
			lineHeight.min,
			lineHeight.max,
			DEFAULT_TEXT_FX.lineHeight,
		),
		fontWeight:
			typeof value.fontWeight === "number" && Number.isFinite(value.fontWeight)
				? Math.round(clampedOr(value.fontWeight, fontWeight.min, fontWeight.max, 400))
				: null,
		shadow: clampedOr(value.shadow, 0, 1, 0),
		glow: clampedOr(value.glow, 0, 1, 0),
		strokeWidth: clampedOr(value.strokeWidth, strokeWidth.min, strokeWidth.max, 0),
		strokeColor: colorOr(value.strokeColor, DEFAULT_TEXT_FX.strokeColor),
		gradientColor: colorOr(value.gradientColor, null),
		backgroundShape: (TEXT_BACKGROUND_SHAPES as readonly unknown[]).includes(
			value.backgroundShape,
		)
			? (value.backgroundShape as TextBackgroundShape)
			: DEFAULT_TEXT_FX.backgroundShape,
	};
	return isNeutralTextFx(fx) ? undefined : fx;
}

/** Merge a change into an annotation's fx; returns `undefined` once they are neutral again. */
export function patchTextFx(
	current: AnnotationTextFx | undefined,
	patch: Partial<AnnotationTextFx>,
): AnnotationTextFx | undefined {
	return normalizeAnnotationTextFx({ ...DEFAULT_TEXT_FX, ...current, ...patch });
}

/** The fx an annotation draws with (defaults when it has none). */
export function resolveTextFx(annotation: Pick<AnnotationRegion, "textFx">): AnnotationTextFx {
	return annotation.textFx ?? DEFAULT_TEXT_FX;
}

/** Whether a text annotation needs the animated-text renderer. */
export function usesTextFx(annotation: Pick<AnnotationRegion, "type" | "textFx">): boolean {
	return annotation.type === "text" && annotation.textFx !== undefined;
}

export function resolveTextFontWeight(
	style: Pick<AnnotationTextStyle, "fontWeight">,
	fx: AnnotationTextFx,
): number {
	return fx.fontWeight ?? (style.fontWeight === "bold" ? 700 : 400);
}

// ---------------------------------------------------------------------------
// Title presets
// ---------------------------------------------------------------------------

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/text-presets.ts

const TEXT_PRESET_GROUPS = ["titles", "lowerThirds", "callouts", "statements", "code"] as const;
type TextPresetGroup = (typeof TEXT_PRESET_GROUPS)[number];

export interface TextPresetStyle {
	fontFamily: string;
	fontSize: number;
	fontWeight: number;
	italic: boolean;
	uppercase: boolean;
	align: AnnotationTextStyle["textAlign"];
	letterSpacing: number;
	lineHeight: number;
	shadow: number;
	glow: number;
	strokeWidth: number;
	strokeColor: string;
	backgroundShape: TextBackgroundShape;
	backgroundColor: string | null;
	color: string | null;
	gradientColor: string | null;
	animationIn: TextAnimation;
	animationInDuration: number;
	animationOut: TextAnimation;
	animationOutDuration: number;
}

export interface TextPreset {
	id: string;
	group: TextPresetGroup;
	style: TextPresetStyle;
	/** Presets that imply placement (a lower third) move the box centre here, in 0..1. */
	center?: { x: number; y: number };
}

const SANS = getDefaultAnnotationFontFamily();
const SERIF = 'Georgia, "Times New Roman", serif';
const MONO = 'Menlo, Consolas, "Courier New", monospace';

const PRESET_BASE: Omit<TextPresetStyle, "fontFamily" | "fontSize" | "fontWeight"> = {
	italic: false,
	uppercase: false,
	align: "center",
	letterSpacing: 0,
	lineHeight: 1.2,
	shadow: 0,
	glow: 0,
	strokeWidth: 0,
	strokeColor: "#000000",
	backgroundShape: "line",
	backgroundColor: null,
	color: null,
	gradientColor: null,
	animationIn: "fade",
	animationInDuration: 0.2,
	animationOut: "fade",
	animationOutDuration: 0.2,
};

function preset(
	id: string,
	group: TextPresetGroup,
	style: Partial<TextPresetStyle> &
		Pick<TextPresetStyle, "fontFamily" | "fontSize" | "fontWeight">,
	center?: { x: number; y: number },
): TextPreset {
	return { id, group, style: { ...PRESET_BASE, ...style }, ...(center ? { center } : {}) };
}

/**
 * Cap's 16 presets with Cap's numbers. Cap's `highlight` background is
 * Framelo's per-line background; Cap's `box` with a colour is the block box.
 */
export const TEXT_PRESETS: TextPreset[] = [
	preset("title", "titles", {
		fontFamily: SANS,
		fontSize: 96,
		fontWeight: 700,
		letterSpacing: -1,
		lineHeight: 1.1,
		shadow: 0.35,
		animationIn: "slideUp",
		animationInDuration: 0.35,
		animationOutDuration: 0.25,
	}),
	preset("headline", "titles", {
		fontFamily: SANS,
		fontSize: 112,
		fontWeight: 800,
		letterSpacing: -3,
		lineHeight: 1,
		shadow: 0.3,
		animationIn: "words",
		animationInDuration: 0.6,
		animationOutDuration: 0.25,
	}),
	preset("cinematic", "titles", {
		fontFamily: SERIF,
		fontSize: 64,
		fontWeight: 400,
		uppercase: true,
		letterSpacing: 12,
		lineHeight: 1.2,
		shadow: 0.25,
		animationIn: "tracking",
		animationInDuration: 0.9,
		animationOut: "tracking",
		animationOutDuration: 0.6,
	}),
	preset("gradient", "titles", {
		fontFamily: SANS,
		fontSize: 104,
		fontWeight: 800,
		letterSpacing: -2,
		lineHeight: 1.05,
		color: "#ffffff",
		gradientColor: "#b388ff",
		animationIn: "zoom",
		animationInDuration: 0.45,
		animationOutDuration: 0.3,
	}),
	preset(
		"lowerThird",
		"lowerThirds",
		{
			fontFamily: SANS,
			fontSize: 40,
			fontWeight: 600,
			align: "left",
			lineHeight: 1.25,
			shadow: 0.4,
			animationIn: "slideRight",
			animationInDuration: 0.35,
			animationOutDuration: 0.25,
		},
		{ x: 0.22, y: 0.85 },
	),
	preset(
		"nameTag",
		"lowerThirds",
		{
			fontFamily: SANS,
			fontSize: 32,
			fontWeight: 600,
			align: "left",
			letterSpacing: 0.5,
			backgroundShape: "pill",
			backgroundColor: "#000000",
			color: "#ffffff",
			animationIn: "slideRight",
			animationInDuration: 0.3,
		},
		{ x: 0.2, y: 0.86 },
	),
	preset(
		"caption",
		"lowerThirds",
		{
			fontFamily: SANS,
			fontSize: 34,
			fontWeight: 500,
			lineHeight: 1.3,
			backgroundShape: "box",
			backgroundColor: "#000000",
			color: "#ffffff",
			animationInDuration: 0.25,
			animationOutDuration: 0.25,
		},
		{ x: 0.5, y: 0.88 },
	),
	preset("kicker", "callouts", {
		fontFamily: SANS,
		fontSize: 26,
		fontWeight: 700,
		uppercase: true,
		letterSpacing: 6,
		shadow: 0.2,
	}),
	preset("label", "callouts", {
		fontFamily: SANS,
		fontSize: 28,
		fontWeight: 600,
		letterSpacing: 0.3,
		backgroundShape: "pill",
		backgroundColor: "#007aff",
		color: "#ffffff",
		animationIn: "pop",
		animationInDuration: 0.3,
	}),
	preset("highlight", "callouts", {
		fontFamily: SANS,
		fontSize: 56,
		fontWeight: 700,
		lineHeight: 1.25,
		backgroundShape: "line",
		backgroundColor: "#ffe14d",
		color: "#111111",
		animationIn: "wipe",
		animationInDuration: 0.5,
		animationOutDuration: 0.25,
	}),
	preset("sticker", "callouts", {
		fontFamily: SANS,
		fontSize: 88,
		fontWeight: 900,
		letterSpacing: -1,
		lineHeight: 1.1,
		shadow: 0.3,
		strokeWidth: 8,
		color: "#ffffff",
		animationIn: "bounce",
		animationInDuration: 0.5,
		animationOut: "pop",
		animationOutDuration: 0.25,
	}),
	preset("neon", "callouts", {
		fontFamily: SANS,
		fontSize: 84,
		fontWeight: 700,
		letterSpacing: 1,
		lineHeight: 1.1,
		glow: 1,
		color: "#7df9ff",
		animationInDuration: 0.5,
		animationOutDuration: 0.4,
	}),
	preset("stat", "statements", {
		fontFamily: SANS,
		fontSize: 160,
		fontWeight: 800,
		letterSpacing: -2,
		lineHeight: 1,
		shadow: 0.3,
		animationIn: "pop",
		animationInDuration: 0.4,
		animationOutDuration: 0.25,
	}),
	preset("quote", "statements", {
		fontFamily: SERIF,
		fontSize: 56,
		fontWeight: 500,
		italic: true,
		lineHeight: 1.35,
		shadow: 0.2,
		animationIn: "words",
		animationInDuration: 0.8,
		animationOutDuration: 0.3,
	}),
	preset("code", "code", {
		fontFamily: MONO,
		fontSize: 36,
		fontWeight: 400,
		align: "left",
		lineHeight: 1.4,
		backgroundShape: "box",
		backgroundColor: "#0f1115",
		color: "#e6edf3",
	}),
	preset("typewriter", "code", {
		fontFamily: MONO,
		fontSize: 44,
		fontWeight: 500,
		align: "left",
		lineHeight: 1.3,
		animationIn: "typewriter",
		animationInDuration: 0.8,
	}),
];

/** The bold toggle covers 400 and 700; any other weight is kept as a numeric override. */
function splitPresetWeight(weight: number) {
	const fontWeight: AnnotationTextStyle["fontWeight"] = weight >= 600 ? "bold" : "normal";
	const exact = fontWeight === "bold" ? 700 : 400;
	return { fontWeight, override: weight === exact ? null : weight };
}

/**
 * Everything the preset styles is applied, including clearing the
 * background, gradient, stroke and glow a previous preset left behind;
 * content, timing and (unless the preset implies placement) position stay the
 * user's. The box scales with the font change, top edge fixed, like Cap.
 */
export function applyTextPreset(
	annotation: Pick<AnnotationRegion, "position" | "size" | "style" | "textFx">,
	textPreset: TextPreset,
): Pick<AnnotationRegion, "position" | "size" | "style" | "textFx"> {
	const style = textPreset.style;
	const boxScale = style.fontSize / (annotation.style.fontSize || 32);
	const width = Math.min(annotation.size.width * boxScale, 100);
	const height = Math.min(annotation.size.height * boxScale, 100);
	const centerX = annotation.position.x + annotation.size.width / 2;
	const position = textPreset.center
		? { x: textPreset.center.x * 100 - width / 2, y: textPreset.center.y * 100 - height / 2 }
		: { x: centerX - width / 2, y: annotation.position.y };
	const weight = splitPresetWeight(style.fontWeight);
	return {
		position,
		size: { width, height },
		style: {
			...annotation.style,
			fontFamily: style.fontFamily,
			fontSize: style.fontSize,
			fontWeight: weight.fontWeight,
			fontStyle: style.italic ? "italic" : "normal",
			textAlign: style.align,
			backgroundColor: style.backgroundColor ?? "transparent",
			...(style.color === null ? {} : { color: style.color }),
		},
		textFx: normalizeAnnotationTextFx({
			animationIn: style.animationIn,
			animationOut: style.animationOut,
			animationInDuration: style.animationInDuration,
			animationOutDuration: style.animationOutDuration,
			uppercase: style.uppercase,
			letterSpacing: style.letterSpacing,
			lineHeight: style.lineHeight,
			fontWeight: weight.override,
			shadow: style.shadow,
			glow: style.glow,
			strokeWidth: style.strokeWidth,
			strokeColor: style.strokeColor,
			gradientColor: style.gradientColor,
			backgroundShape: style.backgroundShape,
		} satisfies AnnotationTextFx),
	};
}
