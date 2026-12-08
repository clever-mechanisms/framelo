import { buildActiveCaptionLayout } from "@/lib/scene/captions/captionLayout";
import {
	CAPTION_LINE_HEIGHT,
	getCaptionPadding,
	getCaptionScaledFontSize,
	getCaptionScaledStrokeWidth,
	getCaptionTextMaxWidth,
	resolveCaptionFontWeight,
} from "@/lib/scene/captions/captionStyle";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	type CaptionFontWeight,
	getDefaultCaptionFontFamily,
	hasVisibleCaptions,
} from "@/lib/scene/model/captions";

/**
 * Auto captions in the scene. The preview renders them as DOM (so they can be edited in
 * place), export rasterizes them onto a canvas sprite; both size, place and wrap the text here.
 */

export type CaptionLayout = NonNullable<ReturnType<typeof buildActiveCaptionLayout>>;

/** Caption text size for a scene viewport `viewportWidth` px wide. */
export interface CaptionTextMetrics {
	fontFamily: string;
	fontSize: number;
	fontWeight: CaptionFontWeight;
	strokeWidthPx: number;
	/** Wrap width of a caption line. */
	maxTextWidthPx: number;
	/** Box padding around the text. */
	padding: { x: number; y: number };
	/** The CSS/canvas font shorthand. */
	font: string;
}

/** Shared caption box geometry for DOM preview, Canvas export and keystroke collision avoidance. */
export interface CaptionBoxRect {
	x: number;
	y: number;
	width: number;
	height: number;
	centerX: number;
	centerY: number;
	lineHeight: number;
}

export function getCaptionTextMetrics(
	settings: AutoCaptionSettings,
	viewportWidth: number,
): CaptionTextMetrics {
	const fontFamily = settings.fontFamily || getDefaultCaptionFontFamily();
	const fontSize = getCaptionScaledFontSize(settings.fontSize, viewportWidth, settings.maxWidth);
	const fontWeight = resolveCaptionFontWeight(settings);
	return {
		fontFamily,
		fontSize,
		fontWeight,
		strokeWidthPx: getCaptionScaledStrokeWidth(settings.strokeWidth, fontSize),
		maxTextWidthPx: getCaptionTextMaxWidth(viewportWidth, settings.maxWidth, fontSize),
		padding: getCaptionPadding(fontSize),
		font: `${fontWeight} ${fontSize}px ${fontFamily}`,
	};
}

/**
 * Box bounds for a laid-out caption inside a `viewportWidth` × `viewportHeight` frame,
 * honouring `verticalPosition` ("bottom" | "middle" | "top") and edge offset.
 */
export function getCaptionBoxRect(
	layout: CaptionLayout,
	settings: AutoCaptionSettings,
	metrics: CaptionTextMetrics,
	viewportWidth: number,
	viewportHeight: number,
): CaptionBoxRect {
	const lineHeight = metrics.fontSize * CAPTION_LINE_HEIGHT;
	const textBlockHeight = layout.visibleLines.length * lineHeight;
	const height = textBlockHeight + metrics.padding.y * 2;
	const maxMeasuredWidth = layout.visibleLines.reduce(
		(largest, line) => Math.max(largest, line.width),
		0,
	);
	const width = Math.min(
		viewportWidth * (settings.maxWidth / 100) + metrics.padding.x * 2,
		maxMeasuredWidth + metrics.padding.x * 2,
	);
	const centerX = viewportWidth / 2;
	const edgeOffsetPx = (viewportHeight * settings.bottomOffset) / 100;

	let centerY: number;
	if (settings.verticalPosition === "top") {
		centerY = edgeOffsetPx + height / 2;
	} else if (settings.verticalPosition === "middle") {
		centerY = viewportHeight / 2;
	} else {
		centerY = viewportHeight - edgeOffsetPx - height / 2;
	}

	return {
		x: centerX - width / 2,
		y: centerY - height / 2,
		width,
		height,
		centerX,
		centerY,
		lineHeight,
	};
}

/**
 * The caption block showing at `timeMs` (source time), wrapped with `measureContext`
 * (its font is set to the caption font), or null when none shows.
 */
export function layoutCaptionAt(
	cues: CaptionCue[],
	settings: AutoCaptionSettings,
	timeMs: number,
	metrics: CaptionTextMetrics,
	measureContext: CanvasRenderingContext2D,
): CaptionLayout | null {
	if (!hasVisibleCaptions(settings, cues)) {
		return null;
	}
	measureContext.font = metrics.font;
	return buildActiveCaptionLayout({
		cues,
		timeMs,
		settings,
		maxWidthPx: metrics.maxTextWidthPx,
		measureText: (text) => measureContext.measureText(text).width,
	});
}
