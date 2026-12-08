import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import {
	type AnimatedTextBox,
	animatedTextFrameKey,
	getAnimatedTextOverscan,
	renderAnimatedText,
} from "./animatedTextRenderer";

/**
 * An offscreen canvas holding one animated text annotation, redrawn only when
 * its animation state changes (every frame of an enter/exit edge, once at
 * rest). The exporter uploads it as a sprite texture; the box sits
 * `margin` px inside the canvas so slides, zoom, glow and shadow fit.
 */
export interface AnimatedTextSurface {
	canvas: HTMLCanvasElement;
	context: CanvasRenderingContext2D;
	margin: number;
	box: AnimatedTextBox;
	scaleFactor: number;
	/** Canvas px per box px (see textRasterScale.ts). */
	pixelRatio: number;
	key: string | null;
}

export function createAnimatedTextSurface(
	annotation: AnnotationRegion,
	width: number,
	height: number,
	scaleFactor: number,
	pixelRatio = 1,
	createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
): AnimatedTextSurface | null {
	if (width <= 0 || height <= 0) return null;
	const margin = getAnimatedTextOverscan(annotation, width, height, scaleFactor);
	const canvas = createCanvas();
	canvas.width = Math.max(1, Math.ceil((width + margin * 2) * pixelRatio));
	canvas.height = Math.max(1, Math.ceil((height + margin * 2) * pixelRatio));
	const context = canvas.getContext("2d");
	if (!context) return null;
	context.imageSmoothingEnabled = true;
	context.imageSmoothingQuality = "high";
	return {
		canvas,
		context,
		margin,
		box: { x: margin, y: margin, width, height },
		scaleFactor,
		pixelRatio,
		key: null,
	};
}

/** Redraw the surface for `timeMs` if its frame changed; returns whether it did. */
export function redrawAnimatedTextSurface(
	surface: AnimatedTextSurface,
	annotation: AnnotationRegion,
	timeMs: number,
): boolean {
	const key = animatedTextFrameKey(annotation, timeMs, surface.scaleFactor);
	if (key === surface.key) return false;
	surface.key = key;
	const { context, canvas, pixelRatio } = surface;
	context.setTransform(1, 0, 0, 1, 0, 0);
	context.clearRect(0, 0, canvas.width, canvas.height);
	context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
	renderAnimatedText(context, annotation, surface.box, surface.scaleFactor, timeMs);
	return true;
}
