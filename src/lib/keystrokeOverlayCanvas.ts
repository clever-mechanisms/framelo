// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/layers/keyboard.rs
/*
 * Canvas drawing for the keystroke overlay, shared by the editor preview and the exporter so
 * both show the same pixels. The model and the layout live in `keystrokeOverlay.ts`.
 */

import {
	getCaptionBoxRect,
	getCaptionTextMetrics,
	layoutCaptionAt,
} from "@/lib/scene/compositor/captionLayer";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	getDefaultCaptionFontFamily,
	hasVisibleCaptions,
} from "@/lib/scene/model/captions";
import {
	getKeystrokeFontSize,
	type KeystrokeOverlayData,
	type KeystrokeOverlayLayout,
	type KeystrokeOverlaySettings,
	layoutKeystrokeOverlay,
	type OverlayRect,
	resolveKeystrokeOverlayFrame,
} from "./keystrokeOverlay";

/** Captions drawn on the same frame, which the overlay keeps clear of. */
export interface KeystrokeCaptionContext {
	cues: CaptionCue[];
	settings: AutoCaptionSettings;
}

function getKeystrokeOverlayFont(settings: KeystrokeOverlaySettings, fontSize: number) {
	return `${settings.fontWeight} ${fontSize}px ${settings.fontFamily || getDefaultCaptionFontFamily()}`;
}

/**
 * The caption box at a source time, laid out like the rendered captions
 * (`buildActiveCaptionLayout`, without the entrance animation), or null when no caption shows.
 */
export function measureCaptionBoxRect(
	ctx: CanvasRenderingContext2D,
	captions: KeystrokeCaptionContext | null | undefined,
	width: number,
	height: number,
	sourceTimeMs: number,
): OverlayRect | null {
	if (!captions || !hasVisibleCaptions(captions.settings, captions.cues)) return null;
	const { settings } = captions;
	const metrics = getCaptionTextMetrics(settings, width);
	ctx.save();
	const layout = layoutCaptionAt(captions.cues, settings, Math.round(sourceTimeMs), metrics, ctx);
	ctx.restore();
	if (!layout) return null;
	const rect = getCaptionBoxRect(layout, settings, metrics, width, height);
	return {
		x: rect.x,
		y: rect.y,
		width: rect.width,
		height: rect.height,
	};
}

export interface PreparedKeystrokeOverlay {
	layout: KeystrokeOverlayLayout;
	opacity: number;
	font: string;
	settings: KeystrokeOverlaySettings;
	/** Changes whenever the rasterized box would look different. */
	key: string;
}

/**
 * The overlay for one frame of `width` × `height`, or null when nothing shows. The caption
 * box is only measured when keys show.
 */
export function prepareKeystrokeOverlay(
	ctx: CanvasRenderingContext2D,
	data: KeystrokeOverlayData | null | undefined,
	width: number,
	height: number,
	timelineTimeMs: number,
	getCaptionRect: () => OverlayRect | null,
): PreparedKeystrokeOverlay | null {
	if (!data) return null;
	const frame = resolveKeystrokeOverlayFrame(data, timelineTimeMs);
	if (!frame) return null;
	const { settings } = data;
	const fontSize = getKeystrokeFontSize(settings, height);
	const font = getKeystrokeOverlayFont(settings, fontSize);
	ctx.save();
	ctx.font = font;
	const layout = layoutKeystrokeOverlay({
		settings,
		frame,
		frameWidth: width,
		frameHeight: height,
		measureText: (text) => ctx.measureText(text).width,
		captionRect: getCaptionRect(),
	});
	ctx.restore();
	return {
		layout,
		opacity: frame.opacity,
		font,
		settings,
		key: [
			layout.lines.join("\n"),
			font,
			layout.box.width.toFixed(2),
			layout.box.height.toFixed(2),
			settings.textColor,
			settings.backgroundColor,
			settings.backgroundOpacity,
		].join("|"),
	};
}

function hexToRgba(hex: string, alpha: number) {
	const value = Number.parseInt(hex.slice(1), 16);
	return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

/**
 * Draws the box and its text at full opacity with the box's top-left corner at
 * (`originX`, `originY`). Callers apply the fade with `globalAlpha` or a sprite alpha.
 */
export function drawKeystrokeOverlayBox(
	ctx: CanvasRenderingContext2D,
	overlay: PreparedKeystrokeOverlay,
	originX: number,
	originY: number,
) {
	const { layout, settings } = overlay;
	const { box } = layout;
	ctx.save();
	ctx.fillStyle = hexToRgba(settings.backgroundColor, settings.backgroundOpacity / 100);
	ctx.beginPath();
	ctx.roundRect(originX, originY, box.width, box.height, layout.radius);
	ctx.fill();
	ctx.font = overlay.font;
	ctx.fillStyle = settings.textColor;
	ctx.textAlign = "left";
	ctx.textBaseline = "middle";
	layout.lines.forEach((line, index) => {
		ctx.fillText(
			line,
			originX + layout.padding,
			originY + layout.padding + layout.lineHeight * index + layout.lineHeight / 2,
		);
	});
	ctx.restore();
}

/**
 * Draws the overlay for one frame onto a full-frame canvas (the editor preview).
 * `timelineTimeMs` drives the overlay; `sourceTimeMs` places the captions it avoids.
 */
export function renderKeystrokeOverlay(
	ctx: CanvasRenderingContext2D,
	data: KeystrokeOverlayData | null | undefined,
	width: number,
	height: number,
	timelineTimeMs: number,
	sourceTimeMs: number,
	captions?: KeystrokeCaptionContext | null,
): PreparedKeystrokeOverlay | null {
	if (!data?.settings.enabled || data.segments.length === 0) return null;
	const overlay = prepareKeystrokeOverlay(ctx, data, width, height, timelineTimeMs, () =>
		measureCaptionBoxRect(ctx, captions, width, height, sourceTimeMs),
	);
	if (!overlay) return null;
	ctx.save();
	ctx.globalAlpha = overlay.opacity;
	drawKeystrokeOverlayBox(ctx, overlay, overlay.layout.box.x, overlay.layout.box.y);
	ctx.restore();
	return overlay;
}
