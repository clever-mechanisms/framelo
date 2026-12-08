import { BlurFilter, Container, Sprite, Texture } from "pixi.js";
import {
	drawWallpaperCover,
	isWallpaperImageUrl,
	paintWallpaperStyle,
	resolveExportWallpaper,
	resolveExportWallpaperImageUrl,
	resolveExportWallpaperVideoUrl,
} from "@/lib/scene/compositor/wallpaper";
import { getSceneEffectMetrics } from "@/lib/scene/frame/sceneEffects";
import type { FrameStyle } from "@/lib/scene/sceneSettings";
import { isVideoWallpaperSource } from "@/lib/wallpapers";
import {
	applyCoverLayoutToSprite,
	configureHighQuality2DContext,
	createTextureFromSource,
	type MutableVideoTextureSource,
} from "./textureSources";
import type { VideoFrameStager } from "./videoFrameStaging";
import { VideoWallpaperSource, type WallpaperFramePresenter } from "./videoWallpaperSource";

interface BackgroundLayerOptions {
	width: number;
	height: number;
	frame: Pick<FrameStyle, "wallpaper" | "backgroundBlur">;
	/** The Pixi renderer's resolution, for the live wallpaper blur filter. */
	resolution: number;
}

function loadWallpaperImage(imageUrl: string): Promise<HTMLImageElement> {
	const img = new Image();
	if (
		imageUrl.startsWith("http") &&
		window.location.origin &&
		!imageUrl.startsWith(window.location.origin)
	) {
		img.crossOrigin = "anonymous";
	}

	return new Promise<HTMLImageElement>((resolve, reject) => {
		img.onload = () => resolve(img);
		img.onerror = (err) => {
			console.error("[FrameRenderer] Failed to load background image:", imageUrl, err);
			reject(new Error(`Failed to load background image: ${imageUrl}`));
		};
		img.src = imageUrl;
	});
}

/**
 * The export's wallpaper under the scene: a colour, gradient or image painted once (blurred
 * up front), or a video wallpaper uploaded every frame and blurred by a filter.
 */
export class ExportBackgroundLayer implements WallpaperFramePresenter {
	readonly container = new Container();
	private sprite: Sprite | null = null;
	private textureSource: MutableVideoTextureSource | null = null;
	private blurFilter: BlurFilter | null = null;
	private videoSource: VideoWallpaperSource | null = null;

	constructor(
		private readonly options: BackgroundLayerOptions,
		private readonly stager: VideoFrameStager,
	) {}

	async setup(): Promise<void> {
		this.reset();

		const wallpaper = await resolveExportWallpaper(this.options.frame.wallpaper);

		try {
			if (isVideoWallpaperSource(wallpaper)) {
				await this.openVideoWallpaper(wallpaper);
				return;
			}
			await this.paintStaticWallpaper(wallpaper);
		} catch (error) {
			console.error("[FrameRenderer] Error setting up background, using fallback:", error);
			this.showFallback();
		}
	}

	/** Whether a video wallpaper needs a frame synced for each output frame. */
	hasVideoSource(): boolean {
		return this.videoSource?.isActive ?? false;
	}

	/** Shows the video wallpaper's frame for `timeSeconds` on the timeline. */
	syncVideoFrame(timeSeconds: number): Promise<void> {
		return this.videoSource?.sync(timeSeconds) ?? Promise.resolve();
	}

	async presentWallpaperFrame(
		source: CanvasImageSource | VideoFrame,
		sourceWidth: number,
		sourceHeight: number,
	): Promise<void> {
		let resolvedSource: CanvasImageSource | VideoFrame = source;
		if (typeof VideoFrame !== "undefined" && source instanceof VideoFrame) {
			resolvedSource = await this.stager.detach(
				source,
				"background",
				sourceWidth,
				sourceHeight,
			);
		} else if (
			typeof HTMLVideoElement !== "undefined" &&
			source instanceof HTMLVideoElement &&
			sourceWidth > 0 &&
			sourceHeight > 0
		) {
			// Copies the wallpaper video's current frame to the background staging canvas.
			resolvedSource = this.stager.stageImage(
				source,
				"background",
				sourceWidth,
				sourceHeight,
			);
		}

		if (!this.sprite) {
			this.sprite = this.createVideoSprite(resolvedSource);
		} else if (this.textureSource) {
			this.textureSource.resource = resolvedSource;
			this.textureSource.update();
		}

		applyCoverLayoutToSprite(
			this.sprite,
			sourceWidth,
			sourceHeight,
			this.options.width,
			this.options.height,
		);
	}

	/** Adds the textures to destroy once the Pixi application is gone. */
	collectTextures(textures: Set<Texture>): void {
		if (this.sprite?.texture) textures.add(this.sprite.texture);
	}

	/** Detaches and destroys the blur filter (before the Pixi application goes). */
	releaseFilters(): void {
		if (this.sprite) {
			this.sprite.filters = null;
		}
		this.blurFilter?.destroy();
	}

	/** Forgets the sprite (its texture is destroyed by the renderer) and stops the video. */
	dispose(): void {
		this.sprite = null;
		this.textureSource = null;
		this.blurFilter = null;
		this.videoSource?.dispose();
		this.videoSource = null;
	}

	private reset(): void {
		this.videoSource?.dispose();
		this.videoSource = null;

		const backgroundTexture = this.sprite?.texture ?? null;
		this.sprite?.destroy({ texture: false, textureSource: false });
		backgroundTexture?.destroy(true);

		this.sprite = null;
		this.textureSource = null;
		this.blurFilter = null;
		this.container.removeChildren();
	}

	private async openVideoWallpaper(wallpaper: string): Promise<void> {
		const videoSrc = await resolveExportWallpaperVideoUrl(wallpaper);
		this.videoSource = new VideoWallpaperSource(this, this.stager);
		if (!(await this.videoSource.open(videoSrc, wallpaper))) {
			throw new Error(`Failed to load video wallpaper: ${wallpaper}`);
		}
	}

	private async paintStaticWallpaper(wallpaper: string): Promise<void> {
		const { width, height } = this.options;
		const bgCanvas = document.createElement("canvas");
		bgCanvas.width = width;
		bgCanvas.height = height;
		const bgCtx = configureHighQuality2DContext(bgCanvas.getContext("2d"));

		if (!bgCtx) {
			throw new Error("Failed to get 2D context for background canvas");
		}

		if (isWallpaperImageUrl(wallpaper)) {
			const img = await loadWallpaperImage(await resolveExportWallpaperImageUrl(wallpaper));
			drawWallpaperCover(bgCtx, img, img.width, img.height, width, height);
		} else {
			paintWallpaperStyle(bgCtx, wallpaper, width, height);
		}

		const blurredCanvas =
			this.options.frame.backgroundBlur > 0 ? this.createPreblurredCanvas(bgCanvas) : null;
		this.showCanvas(blurredCanvas ?? bgCanvas);
	}

	private showFallback(): void {
		const fallback = document.createElement("canvas");
		fallback.width = this.options.width;
		fallback.height = this.options.height;
		const ctx = configureHighQuality2DContext(fallback.getContext("2d"));
		if (!ctx) {
			throw new Error("Failed to create fallback background context");
		}
		ctx.fillStyle = "#000000";
		ctx.fillRect(0, 0, fallback.width, fallback.height);
		this.showCanvas(fallback);
	}

	private showCanvas(canvas: HTMLCanvasElement): void {
		this.sprite = new Sprite(Texture.from(canvas));
		this.container.addChild(this.sprite);
		applyCoverLayoutToSprite(
			this.sprite,
			canvas.width,
			canvas.height,
			this.options.width,
			this.options.height,
		);
	}

	/** The first video wallpaper frame's sprite, with the live blur filter when blurred. */
	private createVideoSprite(source: CanvasImageSource | VideoFrame): Sprite {
		const texture = createTextureFromSource(source);
		const sprite = new Sprite(texture);
		this.textureSource = texture.source as unknown as MutableVideoTextureSource;
		this.container.addChild(sprite);

		if (this.options.frame.backgroundBlur > 0) {
			const sceneEffects = getSceneEffectMetrics({
				viewportWidth: this.options.width,
				backgroundBlur: this.options.frame.backgroundBlur,
				shadowIntensity: 0,
			});
			this.blurFilter = new BlurFilter();
			this.blurFilter.blur = sceneEffects.backgroundBlurPx;
			this.blurFilter.quality = 4;
			this.blurFilter.resolution = this.options.resolution;
			this.blurFilter.repeatEdgePixels = true;
			sprite.filters = [this.blurFilter];
		}
		return sprite;
	}

	private createPreblurredCanvas(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement | null {
		const blurredCanvas = document.createElement("canvas");
		blurredCanvas.width = sourceCanvas.width;
		blurredCanvas.height = sourceCanvas.height;
		const blurredCtx = configureHighQuality2DContext(blurredCanvas.getContext("2d"));
		if (!blurredCtx) {
			return null;
		}

		blurredCtx.save();
		const sceneEffects = getSceneEffectMetrics({
			viewportWidth: this.options.width,
			backgroundBlur: this.options.frame.backgroundBlur,
			shadowIntensity: 0,
		});
		const blurPx = sceneEffects.backgroundBlurPx;
		const overscan = sceneEffects.backgroundOverscanPx;
		blurredCtx.filter = `blur(${blurPx}px)`;
		blurredCtx.drawImage(
			sourceCanvas,
			-overscan,
			-overscan,
			blurredCanvas.width + overscan * 2,
			blurredCanvas.height + overscan * 2,
		);
		blurredCtx.restore();

		return blurredCanvas;
	}
}
