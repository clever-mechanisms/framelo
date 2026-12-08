import { type Sprite, Texture } from "pixi.js";

/** A Pixi texture source whose resource is swapped for each new frame. */
export interface MutableVideoTextureSource {
	resource: CanvasImageSource | VideoFrame;
	update: () => void;
}

export function configureHighQuality2DContext(
	context: CanvasRenderingContext2D | null,
): CanvasRenderingContext2D | null {
	if (!context) {
		return null;
	}

	context.imageSmoothingEnabled = true;
	context.imageSmoothingQuality = "high";

	return context;
}

export function createTextureFromSource(source: CanvasImageSource | VideoFrame): Texture {
	if (typeof VideoFrame !== "undefined" && source instanceof VideoFrame) {
		return Texture.from(source as unknown as ImageBitmap);
	}

	return Texture.from(
		source as HTMLCanvasElement | HTMLVideoElement | HTMLImageElement | ImageBitmap,
	);
}

/** Gives `sprite` a new texture for `source` and destroys the old one. */
export function replaceSpriteTexture(
	sprite: Sprite,
	source: CanvasImageSource | VideoFrame,
): MutableVideoTextureSource {
	const nextTexture = createTextureFromSource(source);
	const previousTexture = sprite.texture;
	sprite.texture = nextTexture;
	previousTexture.destroy(true);
	return nextTexture.source as unknown as MutableVideoTextureSource;
}

/** Scales `sprite` to cover a `targetWidth` x `targetHeight` box, centred in it. */
export function applyCoverLayoutToSprite(
	sprite: Sprite,
	sourceWidth: number,
	sourceHeight: number,
	targetWidth: number,
	targetHeight: number,
	mirror = false,
): void {
	const safeSourceWidth = Math.max(1, sourceWidth);
	const safeSourceHeight = Math.max(1, sourceHeight);
	const coverScale = Math.max(targetWidth / safeSourceWidth, targetHeight / safeSourceHeight);

	sprite.anchor.set(0.5);
	sprite.position.set(targetWidth / 2, targetHeight / 2);
	sprite.scale.set(coverScale * (mirror ? -1 : 1), coverScale);
}
