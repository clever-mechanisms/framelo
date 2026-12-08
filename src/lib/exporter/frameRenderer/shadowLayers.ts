import { Container, Sprite, Texture } from "pixi.js";
import { drawSquircleOnCanvas, drawSquircleRingOnCanvas } from "@/lib/geometry/squircle";
import { getFrameBorderPx, getSceneEffectMetrics } from "@/lib/scene/frame/sceneEffects";
import { getShadowFilterPadding } from "@/lib/scene/frame/shadowProfile";
import type { FrameStyle } from "@/lib/scene/sceneSettings";
import { clamp } from "@/lib/valueNormalization";
import { configureHighQuality2DContext, type MutableVideoTextureSource } from "./textureSources";

/** One blurred drop-shadow pass, rasterized on its own canvas sprite. */
export interface ShadowLayer {
	container: Container;
	sprite: Sprite | null;
	canvas: HTMLCanvasElement | null;
	context: CanvasRenderingContext2D | null;
	textureSource: MutableVideoTextureSource | null;
	offsetScale: number;
	alphaScale: number;
	blurScale: number;
}

interface ShadowRasterOptions {
	x: number;
	y: number;
	width: number;
	height: number;
	radius: number;
	offsetY: number;
	alpha: number;
	blur: number;
	/** The frame border also casts the shadow, at its own opacity. */
	border?: { width: number; opacity: number };
}

/** The recording's shadow shape: its device frame card, or the recording itself. */
export interface VideoShadowLayout {
	maskX: number;
	maskY: number;
	maskWidth: number;
	maskHeight: number;
	maskRadius: number;
}

/** Adds the layers to `parent` from child index `firstIndex`, or on top. */
export function createShadowLayers(
	parent: Container,
	configs: ReadonlyArray<{
		offsetScale: number;
		alphaScale: number;
		blurScale: number;
	}>,
	firstIndex?: number,
): ShadowLayer[] {
	return configs.map((config, index) => {
		const container = new Container();
		container.visible = false;
		if (firstIndex === undefined) parent.addChild(container);
		else parent.addChildAt(container, firstIndex + index);

		return {
			container,
			sprite: null,
			canvas: null,
			context: null,
			textureSource: null,
			...config,
		};
	});
}

function ensureShadowLayerCanvas(layer: ShadowLayer, width: number, height: number): void {
	const targetWidth = Math.max(1, Math.ceil(width));
	const targetHeight = Math.max(1, Math.ceil(height));

	if (
		layer.canvas?.width === targetWidth &&
		layer.canvas.height === targetHeight &&
		layer.context &&
		layer.sprite
	) {
		return;
	}

	layer.canvas = document.createElement("canvas");
	layer.canvas.width = targetWidth;
	layer.canvas.height = targetHeight;
	layer.context = configureHighQuality2DContext(layer.canvas.getContext("2d"));

	if (!layer.context) {
		throw new Error("Failed to create shadow export canvas");
	}

	const nextTexture = Texture.from(layer.canvas);
	if (layer.sprite) {
		const previousTexture = layer.sprite.texture;
		layer.sprite.texture = nextTexture;
		layer.textureSource = nextTexture.source as unknown as MutableVideoTextureSource;
		previousTexture.destroy(true);
	} else {
		layer.sprite = new Sprite(nextTexture);
		layer.container.addChild(layer.sprite);
		layer.textureSource = nextTexture.source as unknown as MutableVideoTextureSource;
	}
}

export function rasterizeShadowLayer(layer: ShadowLayer, options: ShadowRasterOptions): void {
	if (options.alpha <= 0 || options.width <= 0 || options.height <= 0) {
		layer.container.visible = false;
		return;
	}

	const borderWidth = Math.max(0, options.border?.width ?? 0);
	const padding = getShadowFilterPadding(options.blur, options.offsetY) + Math.ceil(borderWidth);
	ensureShadowLayerCanvas(layer, options.width + padding * 2, options.height + padding * 2);

	if (!layer.context || !layer.canvas || !layer.sprite) {
		layer.container.visible = false;
		return;
	}

	layer.context.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
	layer.context.save();
	layer.context.filter = options.blur > 0 ? `blur(${options.blur}px)` : "none";
	layer.context.fillStyle = `rgba(0, 0, 0, ${options.alpha})`;
	const shape = {
		x: padding,
		y: padding + options.offsetY,
		width: options.width,
		height: options.height,
		radius: options.radius,
	};
	drawSquircleOnCanvas(layer.context, shape);
	layer.context.fill();
	if (borderWidth > 0 && options.border && options.border.opacity > 0) {
		// The preview's CSS drop-shadow blurs the alpha of video plus border; blur is linear,
		// so adding the border's blurred ring to the video's gives the same shadow.
		layer.context.globalCompositeOperation = "lighter";
		layer.context.fillStyle = `rgba(0, 0, 0, ${options.alpha * options.border.opacity})`;
		drawSquircleRingOnCanvas(layer.context, shape, borderWidth);
		layer.context.fill("evenodd");
	}
	layer.context.restore();

	layer.sprite.position.set(options.x - padding, options.y - padding);
	layer.textureSource?.update();
	layer.container.alpha = 1;
	layer.container.visible = true;
}

/** Rasterizes the recording's shadow for `layout` (hidden without a layout or a shadow). */
export function layoutVideoShadowLayers(
	layers: readonly ShadowLayer[],
	layout: VideoShadowLayout | null,
	frame: Pick<FrameStyle, "shadowIntensity" | "border">,
	viewportWidth: number,
): void {
	const { shadowIntensity, border } = frame;
	const shadowStrength = clamp(shadowIntensity, 0, 1);
	const effectScale = getSceneEffectMetrics({
		viewportWidth,
		backgroundBlur: 0,
		shadowIntensity: shadowStrength,
	}).viewportScale;
	const borderPx = getFrameBorderPx(border, viewportWidth);
	const borderOpacity = border.opacity;
	// NaN intensity casts no shadow, like zero.
	const castsShadow = shadowIntensity > 0 && shadowStrength > 0;
	for (const layer of layers) {
		if (!layout || !castsShadow) {
			layer.container.visible = false;
			continue;
		}

		const offsetY = layer.offsetScale * effectScale * shadowStrength;
		rasterizeShadowLayer(layer, {
			x: layout.maskX,
			y: layout.maskY,
			width: layout.maskWidth,
			height: layout.maskHeight,
			radius: layout.maskRadius,
			offsetY,
			alpha: layer.alphaScale * shadowStrength,
			blur: Math.max(0, layer.blurScale * effectScale * shadowStrength),
			border: borderPx > 0 ? { width: borderPx, opacity: borderOpacity } : undefined,
		});
	}
}

/** Rasterizes the webcam bubble's shadow for a `width` x `height` bubble. */
export function layoutWebcamShadowLayers(
	layers: readonly ShadowLayer[],
	width: number,
	height: number,
	radius: number,
	shadowStrength: number,
): void {
	for (const layer of layers) {
		if (shadowStrength <= 0) {
			layer.container.visible = false;
			continue;
		}

		const shadowSize = Math.min(width, height);
		const offsetY = shadowSize * layer.offsetScale * shadowStrength;
		rasterizeShadowLayer(layer, {
			x: 0,
			y: 0,
			width,
			height,
			radius,
			offsetY,
			alpha: layer.alphaScale * shadowStrength,
			blur: Math.max(0, shadowSize * layer.blurScale * shadowStrength),
		});
	}
}
