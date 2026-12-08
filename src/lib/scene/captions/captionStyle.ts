import {
	type AutoCaptionAnimation,
	type AutoCaptionSettings,
	type CaptionFontWeight,
	type CaptionHighlightMode,
	DEFAULT_AUTO_CAPTION_SETTINGS,
} from "@/lib/scene/model/captions";
import { normalizeHexColor } from "@/lib/valueNormalization";
import type { CaptionWordState } from "./captionLayout";

export const CAPTION_FONT_WEIGHT: CaptionFontWeight = 400;
export const CAPTION_LINE_HEIGHT = 1.32;
export const CAPTION_ACTIVE_SCALE = 1.08;

const DEFAULT_CAPTION_REFERENCE_WIDTH = 1920 * (DEFAULT_AUTO_CAPTION_SETTINGS.maxWidth / 100);
const STYLE_MATCH_EPSILON = 0.015;

export type CaptionStylePresetId =
	| "cleanBox"
	| "boldSocial"
	| "minimalShadow"
	| "glassPill"
	| "cinema"
	| "karaoke";

interface CaptionStylePresetValues {
	fontSize: number;
	fontWeight: CaptionFontWeight;
	textColor: string;
	inactiveTextColor: string;
	activeTextColor: string;
	backgroundColor: string;
	backgroundOpacity: number;
	boxRadius: number;
	strokeWidth: number;
	strokeColor: string;
	textShadow: boolean;
	uppercase: boolean;
	highlightMode: CaptionHighlightMode;
	highlightColor: string;
	animationStyle: AutoCaptionAnimation;
}

export interface CaptionStylePreset {
	id: CaptionStylePresetId;
	style: CaptionStylePresetValues;
}

export const CAPTION_STYLE_PRESETS: readonly CaptionStylePreset[] = [
	{
		id: "cleanBox",
		style: {
			fontSize: 30,
			fontWeight: 600,
			textColor: "#FFFFFF",
			inactiveTextColor: "#A3A3A3",
			activeTextColor: "#FFFFFF",
			backgroundColor: "#000000",
			backgroundOpacity: 0.72,
			boxRadius: 16,
			strokeWidth: 0,
			strokeColor: "#000000",
			textShadow: true,
			uppercase: false,
			highlightMode: "none",
			highlightColor: "#6366F1",
			animationStyle: "fade",
		},
	},
	{
		id: "boldSocial",
		style: {
			fontSize: 38,
			fontWeight: 800,
			textColor: "#FFFFFF",
			inactiveTextColor: "#E5E7EB",
			activeTextColor: "#FFE066",
			backgroundColor: "#000000",
			backgroundOpacity: 0,
			boxRadius: 0,
			strokeWidth: 3,
			strokeColor: "#000000",
			textShadow: true,
			uppercase: true,
			highlightMode: "scale",
			highlightColor: "#FFE066",
			animationStyle: "pop",
		},
	},
	{
		id: "minimalShadow",
		style: {
			fontSize: 30,
			fontWeight: 600,
			textColor: "#FFFFFF",
			inactiveTextColor: "#A3A3A3",
			activeTextColor: "#FFFFFF",
			backgroundColor: "#000000",
			backgroundOpacity: 0,
			boxRadius: 0,
			strokeWidth: 1,
			strokeColor: "#000000",
			textShadow: true,
			uppercase: false,
			highlightMode: "none",
			highlightColor: "#6366F1",
			animationStyle: "fade",
		},
	},
	{
		id: "glassPill",
		style: {
			fontSize: 30,
			fontWeight: 600,
			textColor: "#F8FAFC",
			inactiveTextColor: "#CBD5E1",
			activeTextColor: "#38BDF8",
			backgroundColor: "#111827",
			backgroundOpacity: 0.65,
			boxRadius: 32,
			strokeWidth: 0,
			strokeColor: "#000000",
			textShadow: false,
			uppercase: false,
			highlightMode: "color",
			highlightColor: "#0EA5E9",
			animationStyle: "rise",
		},
	},
	{
		id: "cinema",
		style: {
			fontSize: 28,
			fontWeight: 600,
			textColor: "#F5F0E6",
			inactiveTextColor: "#C8C2B8",
			activeTextColor: "#F5F0E6",
			backgroundColor: "#000000",
			backgroundOpacity: 0,
			boxRadius: 0,
			strokeWidth: 0,
			strokeColor: "#000000",
			textShadow: true,
			uppercase: false,
			highlightMode: "none",
			highlightColor: "#6366F1",
			animationStyle: "fade",
		},
	},
	{
		id: "karaoke",
		style: {
			fontSize: 34,
			fontWeight: 700,
			textColor: "#FFFFFF",
			inactiveTextColor: "#D4D4D8",
			activeTextColor: "#FFFFFF",
			backgroundColor: "#09090B",
			backgroundOpacity: 0.78,
			boxRadius: 18,
			strokeWidth: 0,
			strokeColor: "#000000",
			textShadow: false,
			uppercase: false,
			highlightMode: "pill",
			highlightColor: "#6366F1",
			animationStyle: "pop",
		},
	},
];

function getCaptionTargetWidth(containerWidth: number, maxWidthPercent: number) {
	return Math.max(1, containerWidth * (maxWidthPercent / 100));
}

export function resolveCaptionFontWeight(
	settings: Pick<AutoCaptionSettings, "fontWeight">,
): CaptionFontWeight {
	return settings.fontWeight ?? CAPTION_FONT_WEIGHT;
}

export function getCaptionScaledFontSize(
	fontSize: number,
	containerWidth: number,
	maxWidthPercent: number,
) {
	return Math.max(
		14,
		fontSize *
			(getCaptionTargetWidth(containerWidth, maxWidthPercent) /
				DEFAULT_CAPTION_REFERENCE_WIDTH),
	);
}

export function getCaptionPadding(fontSize: number) {
	return {
		x: fontSize * 1.1,
		y: fontSize * 0.78,
	};
}

export function getCaptionScaledRadius(radius: number, fontSize: number) {
	const baseline = Math.max(1, DEFAULT_AUTO_CAPTION_SETTINGS.fontSize);
	return Math.max(0, radius * (fontSize / baseline));
}

export function getCaptionScaledStrokeWidth(strokeWidth: number, fontSize: number) {
	if (strokeWidth <= 0) return 0;
	const baseline = Math.max(1, DEFAULT_AUTO_CAPTION_SETTINGS.fontSize);
	return strokeWidth * (fontSize / baseline);
}

export function getCaptionShadowMetrics(fontSize: number) {
	return {
		offsetX: 0,
		offsetY: fontSize * 0.06,
		blur: fontSize * 0.16,
		color: "rgba(0, 0, 0, 0.78)",
	};
}

export function getCaptionTextShadowCss(fontSize: number): string {
	const shadow = getCaptionShadowMetrics(fontSize);
	return `${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blur}px ${shadow.color}`;
}

export function getCaptionWordPillMetrics(fontSize: number) {
	return {
		padX: fontSize * 0.24,
		padY: fontSize * 0.06,
		radius: fontSize * 0.24,
	};
}

export function captionHexToRgba(hex: string, alpha: number): string {
	const normalized = normalizeHexColor(hex, "#000000");
	const value = Number.parseInt(normalized.slice(1), 16);
	const red = (value >> 16) & 255;
	const green = (value >> 8) & 255;
	const blue = value & 255;
	return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function getCaptionTextMaxWidth(
	containerWidth: number,
	maxWidthPercent: number,
	fontSize: number,
) {
	const padding = getCaptionPadding(fontSize);
	return Math.max(
		fontSize * 4,
		getCaptionTargetWidth(containerWidth, maxWidthPercent) - padding.x * 2,
	);
}

export interface CaptionWordVisualState {
	isActive: boolean;
	isInactive: boolean;
	color: string;
	opacity: number;
	scale: number;
	pillBackgroundColor: string | null;
}

export function getCaptionWordVisualState(
	settings: Pick<
		AutoCaptionSettings,
		"highlightMode" | "textColor" | "activeTextColor" | "highlightColor"
	>,
	state: CaptionWordState,
): CaptionWordVisualState {
	switch (settings.highlightMode) {
		case "color":
			if (state === "active") {
				return {
					isActive: true,
					isInactive: false,
					color: settings.activeTextColor,
					opacity: 1,
					scale: 1,
					pillBackgroundColor: null,
				};
			}
			return {
				isActive: false,
				isInactive: true,
				color: settings.textColor,
				opacity: state === "spoken" ? 0.78 : 0.56,
				scale: 1,
				pillBackgroundColor: null,
			};
		case "pill":
			if (state === "active") {
				return {
					isActive: true,
					isInactive: false,
					color: settings.activeTextColor,
					opacity: 1,
					scale: 1,
					pillBackgroundColor: settings.highlightColor,
				};
			}
			return {
				isActive: false,
				isInactive: false,
				color: settings.textColor,
				opacity: state === "upcoming" ? 0.88 : 1,
				scale: 1,
				pillBackgroundColor: null,
			};
		case "scale":
			if (state === "active") {
				return {
					isActive: true,
					isInactive: false,
					color: settings.activeTextColor,
					opacity: 1,
					scale: CAPTION_ACTIVE_SCALE,
					pillBackgroundColor: null,
				};
			}
			return {
				isActive: false,
				isInactive: false,
				color: settings.textColor,
				opacity: state === "upcoming" ? 0.88 : 1,
				scale: 1,
				pillBackgroundColor: null,
			};
		case "none":
		default:
			return {
				isActive: false,
				isInactive: false,
				color: settings.textColor,
				opacity: 1,
				scale: 1,
				pillBackgroundColor: null,
			};
	}
}

export function applyCaptionStylePreset(
	settings: AutoCaptionSettings,
	presetId: CaptionStylePresetId,
): AutoCaptionSettings {
	const preset = CAPTION_STYLE_PRESETS.find((candidate) => candidate.id === presetId);
	if (!preset) return settings;
	return { ...settings, ...preset.style };
}

function sameColor(left: string, right: string): boolean {
	return left.trim().toUpperCase() === right.trim().toUpperCase();
}

function nearNumber(left: number, right: number): boolean {
	return Math.abs(left - right) < STYLE_MATCH_EPSILON;
}

function matchesPresetBackdrop(
	settings: AutoCaptionSettings,
	style: CaptionStylePresetValues,
): boolean {
	if (!nearNumber(settings.backgroundOpacity, style.backgroundOpacity)) return false;
	if (style.backgroundOpacity <= 0) return true;
	return (
		sameColor(settings.backgroundColor, style.backgroundColor) &&
		nearNumber(settings.boxRadius, style.boxRadius)
	);
}

function matchesPresetHighlight(
	settings: AutoCaptionSettings,
	style: CaptionStylePresetValues,
): boolean {
	if (settings.highlightMode !== style.highlightMode) return false;
	if (style.highlightMode === "none") return true;
	if (!sameColor(settings.activeTextColor, style.activeTextColor)) return false;
	return (
		style.highlightMode !== "pill" || sameColor(settings.highlightColor, style.highlightColor)
	);
}

function matchesPresetStroke(
	settings: AutoCaptionSettings,
	style: CaptionStylePresetValues,
): boolean {
	if (!nearNumber(settings.strokeWidth, style.strokeWidth)) return false;
	return style.strokeWidth <= 0 || sameColor(settings.strokeColor, style.strokeColor);
}

export function matchCaptionStylePreset(
	settings: AutoCaptionSettings,
): CaptionStylePresetId | null {
	for (const preset of CAPTION_STYLE_PRESETS) {
		const { style } = preset;
		if (
			settings.fontWeight === style.fontWeight &&
			settings.uppercase === style.uppercase &&
			settings.textShadow === style.textShadow &&
			settings.animationStyle === style.animationStyle &&
			sameColor(settings.textColor, style.textColor) &&
			matchesPresetBackdrop(settings, style) &&
			matchesPresetStroke(settings, style) &&
			matchesPresetHighlight(settings, style)
		) {
			return preset.id;
		}
	}
	return null;
}
