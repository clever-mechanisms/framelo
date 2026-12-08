import type { Graphics } from "pixi.js";
import { drawSquircleRingOnGraphics } from "@/lib/geometry/squircle";
import {
	type DeviceFrameSettings,
	getDeviceFrameLayoutInsets,
} from "@/lib/scene/frame/deviceFrame";
import { type FrameBorderSettings, getFrameBorderColorNumber } from "@/lib/scene/frame/frameStyle";
import {
	ADVANCED_VERTICAL_PADDING_MAX,
	type CropRegion,
	type Padding,
} from "@/lib/scene/model/framing";
import {
	type DeviceFrameChrome,
	type DeviceFrameSceneShapes,
	drawDeviceFrameVideoMask,
	getDeviceFrameSceneShapes,
} from "./deviceFrameLayer";
import { getFrameBorderPx } from "./sceneEffects";

const PADDING_SCALE_FACTOR = 0.2;

export function scalePreviewBorderRadius(
	width: number,
	height: number,
	borderRadiusPercent = 0,
): number {
	if (width <= 0 || height <= 0) {
		return 0;
	}

	return (Math.min(width, height) * Math.min(50, Math.max(0, borderRadiusPercent))) / 100;
}

/**
 * Redraws the frame border around the recording's rounded rect (preview and export share this).
 * `viewportWidth` is the scene width the border thickness is proportional to.
 */
export function drawFrameBorder(
	graphics: Graphics,
	rect: { x: number; y: number; width: number; height: number; radius: number },
	border: FrameBorderSettings | null | undefined,
	viewportWidth: number,
): void {
	graphics.clear();
	const borderPx = getFrameBorderPx(border, viewportWidth);
	if (!border || borderPx <= 0) {
		graphics.visible = false;
		return;
	}
	drawSquircleRingOnGraphics(graphics, rect, borderPx, {
		color: getFrameBorderColorNumber(border),
		alpha: border.opacity,
	});
	graphics.visible = true;
}

/** `computePaddedLayout` insets for the device frame around the (cropped) recording; null without one. */
export function getSceneFrameInsets(
	deviceFrame: DeviceFrameSettings | null | undefined,
	videoWidth: number,
	videoHeight: number,
	cropRegion: CropRegion,
): { top: number; right: number; bottom: number; left: number } | null {
	const contentHeight = videoHeight * cropRegion.height;
	if (!deviceFrame || contentHeight <= 0) return null;
	return getDeviceFrameLayoutInsets(deviceFrame, (videoWidth * cropRegion.width) / contentHeight);
}

/** The video, card and decoration shapes for one layout (the mask, chrome and border draw these). */
export function getSceneFrameShapes(
	layout: PaddedLayoutResult,
	borderRadius: number,
	deviceFrame: DeviceFrameSettings | null | undefined,
): DeviceFrameSceneShapes {
	return getDeviceFrameSceneShapes(deviceFrame, {
		x: layout.centerOffsetX,
		y: layout.centerOffsetY,
		width: layout.croppedDisplayWidth,
		height: layout.croppedDisplayHeight,
		radius: scalePreviewBorderRadius(
			layout.croppedDisplayWidth,
			layout.croppedDisplayHeight,
			borderRadius,
		),
	});
}

/**
 * Draws the video mask, the frame border and the device frame chrome for one layout (preview and
 * both exporters share this). With a frame the border and shadow wrap the chrome card instead of
 * the video. `chromeReady` resolves once the chrome on screen matches.
 */
export function applySceneFrame(params: {
	layout: PaddedLayoutResult;
	/** Corner radius in percent, as the Look tab sets it. */
	borderRadius: number;
	/** Scene width the border thickness is proportional to. */
	viewportWidth: number;
	maskGraphics: Graphics;
	borderGraphics?: Graphics | null;
	frameBorder?: FrameBorderSettings;
	deviceFrame?: DeviceFrameSettings | null;
	deviceFrameChrome?: DeviceFrameChrome | null;
}): { shapes: DeviceFrameSceneShapes; chromeReady: Promise<void> } {
	const shapes = getSceneFrameShapes(params.layout, params.borderRadius, params.deviceFrame);
	drawDeviceFrameVideoMask(params.maskGraphics, shapes);
	if (params.borderGraphics) {
		drawFrameBorder(
			params.borderGraphics,
			shapes.decoration ?? shapes.content,
			shapes.decoration ? params.frameBorder : null,
			params.viewportWidth,
		);
	}
	const chromeReady =
		params.deviceFrameChrome?.update(params.deviceFrame, shapes) ?? Promise.resolve();
	return { shapes, chromeReady };
}

export function isZeroPadding(padding: Padding | number): boolean {
	if (typeof padding === "number") {
		return padding === 0;
	}
	return padding.top === 0 && padding.bottom === 0 && padding.left === 0 && padding.right === 0;
}

export interface PaddedLayoutResult {
	scale: number;
	centerOffsetX: number;
	centerOffsetY: number;
	spriteX: number;
	spriteY: number;
	fullFrameDisplayW: number;
	fullFrameDisplayH: number;
	fullVideoDisplayWidth: number;
	fullVideoDisplayHeight: number;
	croppedDisplayWidth: number;
	croppedDisplayHeight: number;
	cropStartX: number;
	cropStartY: number;
}

export function computePaddedLayout(params: {
	width: number;
	height: number;
	padding: Padding | number;
	frameInsets?: { top: number; right: number; bottom: number; left: number } | null;
	cropRegion: CropRegion;
	videoWidth: number;
	videoHeight: number;
}): PaddedLayoutResult {
	const { width, height, padding, frameInsets, cropRegion, videoWidth, videoHeight } = params;

	// Apply asymmetrical padding
	const p =
		typeof padding === "number"
			? { top: padding, bottom: padding, left: padding, right: padding }
			: padding;

	// Padding is a percentage. Linked padding keeps the original 0-100 scaling
	// behavior; advanced vertical padding gets extra range for positioning.
	const isAdvancedPadding = typeof padding !== "number" && padding.linked === false;
	const clampPercent = (v: number, max = 100) => Math.min(max, Math.max(0, v));
	const leftPercent = clampPercent(p.left);
	const rightPercent = clampPercent(p.right);
	const topPercent = clampPercent(p.top, isAdvancedPadding ? ADVANCED_VERTICAL_PADDING_MAX : 100);
	const bottomPercent = clampPercent(
		p.bottom,
		isAdvancedPadding ? ADVANCED_VERTICAL_PADDING_MAX : 100,
	);
	const leftPadFrac = (leftPercent / 100) * PADDING_SCALE_FACTOR;
	const rightPadFrac = (rightPercent / 100) * PADDING_SCALE_FACTOR;
	const topPadFrac = (Math.min(topPercent, 100) / 100) * PADDING_SCALE_FACTOR;
	const bottomPadFrac = (Math.min(bottomPercent, 100) / 100) * PADDING_SCALE_FACTOR;

	const availableFracW = Math.max(0, 1 - leftPadFrac - rightPadFrac);
	const availableFracH = Math.max(0, 1 - topPadFrac - bottomPadFrac);

	const maxDisplayWidth = width * availableFracW;
	const maxDisplayHeight = height * availableFracH;

	const crop = cropRegion;
	const croppedVideoWidth = videoWidth * crop.width;
	const croppedVideoHeight = videoHeight * crop.height;

	const insets = frameInsets;
	const screenFracW = insets ? 1 - insets.left - insets.right : 1;
	const screenFracH = insets ? 1 - insets.top - insets.bottom : 1;

	const fullFrameVideoW = croppedVideoWidth / screenFracW;
	const fullFrameVideoH = croppedVideoHeight / screenFracH;

	const scale = Math.min(
		fullFrameVideoW > 0 ? maxDisplayWidth / fullFrameVideoW : 0,
		fullFrameVideoH > 0 ? maxDisplayHeight / fullFrameVideoH : 0,
	);

	const fullVideoDisplayWidth = videoWidth * scale;
	const fullVideoDisplayHeight = videoHeight * scale;
	const croppedDisplayWidth = croppedVideoWidth * scale;
	const croppedDisplayHeight = croppedVideoHeight * scale;

	const fullFrameDisplayW = fullFrameVideoW * scale;
	const fullFrameDisplayH = fullFrameVideoH * scale;

	const availableCenterX = leftPadFrac * width + maxDisplayWidth / 2;
	const availableCenterY = isAdvancedPadding
		? (() => {
				const verticalTravel = Math.max(0, height - fullFrameDisplayH);
				const centeredOffsetY = verticalTravel / 2;
				const directionalOffsetY =
					centeredOffsetY +
					((topPercent - bottomPercent) / ADVANCED_VERTICAL_PADDING_MAX) *
						centeredOffsetY;
				const frameOffsetY = Math.min(verticalTravel, Math.max(0, directionalOffsetY));
				return frameOffsetY + fullFrameDisplayH / 2;
			})()
		: topPadFrac * height + maxDisplayHeight / 2;

	const frameCenterX = availableCenterX - fullFrameDisplayW / 2;
	const frameCenterY = availableCenterY - fullFrameDisplayH / 2;

	const centerOffsetX = insets ? frameCenterX + insets.left * fullFrameDisplayW : frameCenterX;
	const centerOffsetY = insets ? frameCenterY + insets.top * fullFrameDisplayH : frameCenterY;

	const spriteX = centerOffsetX - crop.x * fullVideoDisplayWidth;
	const spriteY = centerOffsetY - crop.y * fullVideoDisplayHeight;

	return {
		scale,
		centerOffsetX,
		centerOffsetY,
		spriteX,
		spriteY,
		fullFrameDisplayW,
		fullFrameDisplayH,
		fullVideoDisplayWidth,
		fullVideoDisplayHeight,
		croppedDisplayWidth,
		croppedDisplayHeight,
		cropStartX: crop.x * videoWidth,
		cropStartY: crop.y * videoHeight,
	};
}
