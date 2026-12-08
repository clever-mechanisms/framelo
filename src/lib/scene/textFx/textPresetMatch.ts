import type { AnnotationRegion, AnnotationTextStyle } from "@/lib/scene/model/annotations";
import {
	type AnnotationTextFx,
	resolveTextFontWeight,
	resolveTextFx,
	TEXT_PRESETS,
	type TextPresetStyle,
} from "./textFx";

const near = (a: number, b: number, eps = 0.011) => Math.abs(a - b) < eps;

/** Font, weight, case, alignment and spacing match the preset. */
function matchesPresetTypography(
	style: Pick<AnnotationTextStyle, "fontFamily" | "fontStyle" | "textAlign">,
	weight: number,
	fx: AnnotationTextFx,
	preset: TextPresetStyle,
): boolean {
	return (
		style.fontFamily === preset.fontFamily &&
		weight === preset.fontWeight &&
		(style.fontStyle === "italic") === preset.italic &&
		fx.uppercase === preset.uppercase &&
		style.textAlign === preset.align &&
		near(fx.letterSpacing, preset.letterSpacing) &&
		near(fx.lineHeight, preset.lineHeight)
	);
}

/** Shadow, glow, stroke, background and gradient match the preset (colours only where it sets them). */
function matchesPresetEffects(
	fx: AnnotationTextFx,
	background: string | null,
	preset: TextPresetStyle,
): boolean {
	return (
		near(fx.shadow, preset.shadow) &&
		near(fx.glow, preset.glow) &&
		near(fx.strokeWidth, preset.strokeWidth) &&
		(preset.strokeWidth <= 0 || fx.strokeColor === preset.strokeColor) &&
		(preset.backgroundColor === null || fx.backgroundShape === preset.backgroundShape) &&
		background === (preset.backgroundColor?.toLowerCase() ?? null) &&
		(fx.gradientColor ?? null) === preset.gradientColor
	);
}

function matchesPresetAnimation(fx: AnnotationTextFx, preset: TextPresetStyle): boolean {
	return (
		fx.animationIn === preset.animationIn &&
		fx.animationOut === preset.animationOut &&
		near(fx.animationInDuration, preset.animationInDuration) &&
		near(fx.animationOutDuration, preset.animationOutDuration)
	);
}

/** The preset an annotation still matches (ignoring size, colour and placement), or null. */
export function matchTextPreset(
	annotation: Pick<AnnotationRegion, "style" | "textFx">,
): string | null {
	const fx = resolveTextFx(annotation);
	const weight = resolveTextFontWeight(annotation.style, fx);
	const background =
		annotation.style.backgroundColor && annotation.style.backgroundColor !== "transparent"
			? annotation.style.backgroundColor.toLowerCase()
			: null;
	for (const candidate of TEXT_PRESETS) {
		const preset = candidate.style;
		if (
			matchesPresetTypography(annotation.style, weight, fx, preset) &&
			matchesPresetEffects(fx, background, preset) &&
			matchesPresetAnimation(fx, preset)
		) {
			return candidate.id;
		}
	}
	return null;
}
