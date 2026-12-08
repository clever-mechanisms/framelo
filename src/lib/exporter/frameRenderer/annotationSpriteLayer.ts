import { Container, Sprite, Texture } from "pixi.js";
import { type AnnotationRegion, BASE_PREVIEW_WIDTH } from "@/lib/scene/model/annotations";
import { usesTextFx } from "@/lib/scene/textFx/textFx";
import {
	type AnimatedTextSurface,
	createAnimatedTextSurface,
	redrawAnimatedTextSurface,
} from "../animatedTextSurface";
import {
	type AnnotationRenderAssets,
	preloadAnnotationAssets,
	renderAnnotationToCanvas,
} from "../annotationRenderer";
import { renderTextAnnotationToCanvas } from "../annotationText";
import { bucketTextRasterScale } from "../textRasterScale";

interface AnnotationSpriteEntry {
	annotation: AnnotationRegion;
	sprite: Sprite;
	texture: Texture;
	/** Animated text is redrawn per frame while its enter/exit edge plays. */
	textSurface?: AnimatedTextSurface;
	/** Text box in output px: text re-rasterizes when the camera zoom crosses a raster step. */
	textBox?: { width: number; height: number };
	/** Texture px per output px (the sprite is drawn at 1/rasterScale). */
	rasterScale: number;
}

interface AnnotationRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * Text, figure and image annotations as sprites inside the camera, so they zoom with the
 * recording. Blur and spotlight annotations are composited on the output canvas instead.
 */
export class AnnotationSpriteLayer {
	readonly container = new Container();
	private sprites: AnnotationSpriteEntry[] = [];
	private assets: AnnotationRenderAssets | null = null;
	private scaleFactor = 1;
	private ready = false;

	constructor(
		private readonly annotations: AnnotationRegion[],
		private readonly outputWidth: number,
		private readonly outputHeight: number,
	) {}

	/** Whether the sprites are built (they need the recording's laid-out rect). */
	get isReady(): boolean {
		return this.ready;
	}

	/** Annotation text size relative to the preview, set when the sprites are built. */
	get textScaleFactor(): number {
		return this.scaleFactor;
	}

	/** The preloaded annotation images. */
	get renderAssets(): AnnotationRenderAssets | null {
		return this.assets;
	}

	async preloadAssets(): Promise<void> {
		this.assets = await preloadAnnotationAssets(this.annotations);
	}

	/** Builds a sprite per annotation inside `maskRect` (the output when absent). */
	async build(maskRect: AnnotationRect | undefined): Promise<void> {
		// Match the preview, which sizes annotation text against the recording rect width.
		this.scaleFactor = (maskRect?.width ?? this.outputWidth) / BASE_PREVIEW_WIDTH;
		await this.createSprites(maskRect);
		this.ready = true;
	}

	/** Shows the annotations active at `currentTimeMs`, sharp at the camera's `zoomScale`. */
	update(currentTimeMs: number, zoomScale: number): void {
		for (const entry of this.sprites) {
			entry.sprite.visible =
				currentTimeMs >= entry.annotation.startMs &&
				currentTimeMs <= entry.annotation.endMs;
			if (!entry.sprite.visible) continue;
			if (entry.textBox) this.syncTextRasterScale(entry, entry.textBox, zoomScale);
			if (
				entry.textSurface &&
				redrawAnimatedTextSurface(entry.textSurface, entry.annotation, currentTimeMs)
			) {
				entry.texture.source.update();
			}
		}
	}

	/** Adds the textures to destroy once the Pixi application is gone. */
	collectTextures(textures: Set<Texture>): void {
		for (const entry of this.sprites) {
			textures.add(entry.texture);
		}
	}

	/** Forgets the sprites (their textures are destroyed by the renderer) and the assets. */
	dispose(): void {
		this.assets = null;
		this.sprites = [];
		this.scaleFactor = 1;
		this.ready = false;
	}

	private async createSprites(maskRect: AnnotationRect | undefined): Promise<void> {
		for (const entry of this.sprites) {
			entry.sprite.destroy({ texture: false, textureSource: false });
			entry.texture.destroy(true);
		}
		this.sprites = [];
		this.container.removeChildren();

		const annotations = [...this.annotations].sort(
			(first, second) => first.zIndex - second.zIndex,
		);
		const annotationRect = maskRect ?? {
			x: 0,
			y: 0,
			width: this.outputWidth,
			height: this.outputHeight,
		};

		for (const annotation of annotations) {
			const x = annotationRect.x + (annotation.position.x / 100) * annotationRect.width;
			const y = annotationRect.y + (annotation.position.y / 100) * annotationRect.height;
			const width = (annotation.size.width / 100) * annotationRect.width;
			const height = (annotation.size.height / 100) * annotationRect.height;

			if (width <= 0 || height <= 0) {
				continue;
			}

			if (usesTextFx(annotation)) {
				this.addAnimatedTextSprite(annotation, x, y, width, height);
				continue;
			}

			const canvas = await renderAnnotationToCanvas(
				annotation,
				width,
				height,
				this.scaleFactor,
				this.assets ?? undefined,
			);
			if (!canvas) {
				continue;
			}

			const texture = Texture.from(canvas);
			this.addSprite(texture, x, y, {
				annotation,
				textBox: annotation.type === "text" ? { width, height } : undefined,
			});
		}
	}

	private addAnimatedTextSprite(
		annotation: AnnotationRegion,
		x: number,
		y: number,
		width: number,
		height: number,
	): void {
		const textSurface = createAnimatedTextSurface(annotation, width, height, this.scaleFactor);
		if (!textSurface) return;
		const texture = Texture.from(textSurface.canvas);
		this.addSprite(texture, x - textSurface.margin, y - textSurface.margin, {
			annotation,
			textSurface,
			textBox: { width, height },
		});
	}

	private addSprite(
		texture: Texture,
		x: number,
		y: number,
		entry: Pick<AnnotationSpriteEntry, "annotation" | "textSurface" | "textBox">,
	): void {
		const sprite = new Sprite(texture);
		sprite.position.set(x, y);
		sprite.visible = false;
		this.container.addChild(sprite);
		this.sprites.push({ ...entry, sprite, texture, rasterScale: 1 });
	}

	/**
	 * The annotation layer zooms with the camera, so a text sprite rasterized at
	 * output px softens when zoomed in. Re-rasterize it when the zoom crosses a
	 * raster step (bucketed, so a zoom animation costs a few redraws, not one per frame).
	 */
	private syncTextRasterScale(
		entry: AnnotationSpriteEntry,
		textBox: { width: number; height: number },
		zoomScale: number,
	): void {
		const margin = entry.textSurface?.margin ?? 0;
		const rasterScale = bucketTextRasterScale(
			zoomScale,
			textBox.width + margin * 2,
			textBox.height + margin * 2,
		);
		if (rasterScale === entry.rasterScale) return;

		let canvas: HTMLCanvasElement | null = null;
		if (entry.textSurface) {
			// Drawn by the redraw that follows (a new surface has no frame key yet).
			const surface = createAnimatedTextSurface(
				entry.annotation,
				textBox.width,
				textBox.height,
				this.scaleFactor,
				rasterScale,
			);
			if (surface) {
				entry.textSurface = surface;
				canvas = surface.canvas;
			}
		} else {
			canvas = renderTextAnnotationToCanvas(
				entry.annotation,
				textBox.width,
				textBox.height,
				this.scaleFactor,
				rasterScale,
			);
		}
		if (!canvas) return;

		const texture = Texture.from(canvas);
		entry.sprite.texture = texture;
		entry.texture.destroy(true);
		entry.texture = texture;
		entry.sprite.scale.set(1 / rasterScale);
		entry.rasterScale = rasterScale;
	}
}
