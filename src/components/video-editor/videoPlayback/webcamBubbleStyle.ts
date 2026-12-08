import { getWebcamShadowFilter } from "@/lib/exporter/shadowProfile";
import { getSquircleSvgPath } from "@/lib/geometry/squircle";
import { layoutWebcamBubble, type WebcamBubbleBox } from "@/lib/scene/compositor/webcamBubble";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";

type StyledElement = Pick<HTMLElement, "style">;

/**
 * What the preview last wrote to the webcam bubble's DOM. The layout runs every frame; the
 * bubble only moves while the camera zoom shrinks it, so styles are written only on change.
 */
export interface WebcamBubbleStyleCache {
	bubble: StyledElement | null;
	inner: StyledElement | null;
	x: number;
	y: number;
	width: number;
	height: number;
	radius: number;
	shadow: number;
}

export function createWebcamBubbleStyleCache(): WebcamBubbleStyleCache {
	return {
		bubble: null,
		inner: null,
		x: Number.NaN,
		y: Number.NaN,
		width: Number.NaN,
		height: Number.NaN,
		radius: Number.NaN,
		shadow: Number.NaN,
	};
}

/** The inputs of the bubble layout last computed (see `layoutWebcamBubbleOnChange`). */
export interface WebcamBubbleLayoutMemo {
	webcam: WebcamSettings | null;
	heightPercent: number;
	viewportWidth: number;
	viewportHeight: number;
	zoomScale: number;
}

export function createWebcamBubbleLayoutMemo(): WebcamBubbleLayoutMemo {
	return {
		webcam: null,
		heightPercent: Number.NaN,
		viewportWidth: Number.NaN,
		viewportHeight: Number.NaN,
		zoomScale: Number.NaN,
	};
}

/**
 * `layoutWebcamBubble` into `out`, skipped when nothing it reads changed since the last call
 * (`out` still holds that layout). The zoom only counts when the bubble reacts to it.
 */
export function layoutWebcamBubbleOnChange(
	webcam: WebcamSettings,
	heightPercent: number,
	viewportWidth: number,
	viewportHeight: number,
	zoomScale: number,
	out: WebcamBubbleBox,
	memo: WebcamBubbleLayoutMemo,
): WebcamBubbleBox {
	if (
		memo.webcam === webcam &&
		memo.heightPercent === heightPercent &&
		memo.viewportWidth === viewportWidth &&
		memo.viewportHeight === viewportHeight &&
		(!webcam.reactToZoom || memo.zoomScale === zoomScale)
	) {
		return out;
	}
	memo.webcam = webcam;
	memo.heightPercent = heightPercent;
	memo.viewportWidth = viewportWidth;
	memo.viewportHeight = viewportHeight;
	memo.zoomScale = zoomScale;
	return layoutWebcamBubble(webcam, heightPercent, viewportWidth, viewportHeight, zoomScale, out);
}

/** Hides the bubble (React also writes `display`, so the live value is compared). */
export function hideWebcamBubble(bubble: StyledElement): void {
	if (bubble.style.display !== "none") bubble.style.display = "none";
}

/**
 * Shows the bubble at `box`, clipped to its squircle with the webcam shadow, writing only the
 * styles that differ from the last call for these elements.
 */
export function applyWebcamBubbleStyles(
	bubble: StyledElement,
	inner: StyledElement,
	box: WebcamBubbleBox,
	shadow: number,
	cache: WebcamBubbleStyleCache,
): void {
	const { style } = bubble;
	if (style.display !== "block") style.display = "block";
	if (cache.bubble !== bubble || cache.inner !== inner) {
		Object.assign(cache, createWebcamBubbleStyleCache(), { bubble, inner });
		style.borderRadius = "0px";
		style.boxShadow = "none";
		inner.style.borderRadius = "0px";
		inner.style.overflow = "hidden";
		inner.style.contain = "paint";
	}

	if (box.x !== cache.x) style.left = `${box.x}px`;
	if (box.y !== cache.y) style.top = `${box.y}px`;
	const sizeChanged = box.width !== cache.width || box.height !== cache.height;
	if (sizeChanged) {
		style.width = `${box.width}px`;
		style.height = `${box.height}px`;
		style.aspectRatio = `${box.width} / ${box.height}`;
	}
	if (sizeChanged || box.radius !== cache.radius) {
		const clipPath = `path('${getSquircleSvgPath({
			x: 0,
			y: 0,
			width: box.width,
			height: box.height,
			radius: box.radius,
		})}')`;
		inner.style.clipPath = clipPath;
		inner.style.setProperty("-webkit-clip-path", clipPath);
	}
	if (sizeChanged || shadow !== cache.shadow) {
		style.filter = getWebcamShadowFilter(Math.min(box.width, box.height), shadow);
	}

	cache.x = box.x;
	cache.y = box.y;
	cache.width = box.width;
	cache.height = box.height;
	cache.radius = box.radius;
	cache.shadow = shadow;
}
