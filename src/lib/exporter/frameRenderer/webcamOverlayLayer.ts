import { Container, Graphics, Sprite, type Texture } from "pixi.js";
import { drawSquircleOnGraphics } from "@/lib/geometry/squircle";
import {
	createWebcamBubbleBox,
	getWebcamBubbleHeightPercent,
	layoutWebcamBubble,
} from "@/lib/scene/compositor/webcamBubble";
import {
	getWebcamShadowStrength,
	WEBCAM_SHADOW_LAYER_PROFILES,
} from "@/lib/scene/frame/shadowProfile";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import {
	getWebcamCropSourceRect,
	isWebcamCropRegionDefault,
} from "@/lib/scene/webcam/webcamOverlay";
import { isWebcamVisibleAtSourceTime } from "@/lib/scene/webcam/webcamSync";
import { createShadowLayers, layoutWebcamShadowLayers, type ShadowLayer } from "./shadowLayers";
import {
	applyCoverLayoutToSprite,
	configureHighQuality2DContext,
	createTextureFromSource,
	type MutableVideoTextureSource,
	replaceSpriteTexture,
} from "./textureSources";
import type { VideoFrameStager } from "./videoFrameStaging";
import type { ExportWebcamSource } from "./webcamSource";

type WebcamRenderMode = "hidden" | "live" | "cached";

interface WebcamRenderSource {
	source: CanvasImageSource | VideoFrame;
	width: number;
	height: number;
	mode: "live" | "cached";
}

interface WebcamLayoutCache {
	sourceWidth: number;
	sourceHeight: number;
	width: number;
	height: number;
	positionX: number;
	positionY: number;
	radius: number;
	shadowStrength: number;
	mirror: boolean;
}

/** Live webcam frames drifting further than this from the target show the cached frame. */
const MAX_LIVE_WEBCAM_DRIFT_SECONDS = 0.08;

function areNearlyEqual(first: number, second: number, epsilon = 0.01): boolean {
	return Math.abs(first - second) <= epsilon;
}

function getWebcamSourceDimensions(source: HTMLVideoElement | VideoFrame): {
	width: number;
	height: number;
} {
	if ("displayWidth" in source && "displayHeight" in source) {
		return {
			width: source.displayWidth,
			height: source.displayHeight,
		};
	}

	return {
		width: source.videoWidth,
		height: source.videoHeight,
	};
}

function hasSameLayout(previous: WebcamLayoutCache, next: WebcamLayoutCache): boolean {
	return (
		previous.mirror === next.mirror &&
		areNearlyEqual(previous.sourceWidth, next.sourceWidth) &&
		areNearlyEqual(previous.sourceHeight, next.sourceHeight) &&
		areNearlyEqual(previous.width, next.width) &&
		areNearlyEqual(previous.height, next.height) &&
		areNearlyEqual(previous.positionX, next.positionX) &&
		areNearlyEqual(previous.positionY, next.positionY) &&
		areNearlyEqual(previous.radius, next.radius) &&
		areNearlyEqual(previous.shadowStrength, next.shadowStrength)
	);
}

/**
 * Whether the webcam's live frame may be shown: it has a size, sits within the drift limit of
 * its target time, and a media element source is not mid-seek.
 */
function canUseLiveWebcamSource(
	source: ExportWebcamSource,
	sourceWidth: number,
	sourceHeight: number,
	referenceTimeSeconds: number,
): boolean {
	const activeVideoElement = source.activeVideoElement;
	const expectedTargetTime = source.expectedTargetTimeSeconds(referenceTimeSeconds);
	const measuredTime =
		activeVideoElement && Number.isFinite(activeVideoElement.currentTime)
			? activeVideoElement.currentTime
			: source.lastSyncedTimeSeconds;
	const drift = measuredTime === null ? 0 : Math.abs(measuredTime - expectedTargetTime);
	return (
		sourceWidth > 0 &&
		sourceHeight > 0 &&
		drift <= MAX_LIVE_WEBCAM_DRIFT_SECONDS &&
		(!activeVideoElement ||
			(activeVideoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
				!activeVideoElement.seeking))
	);
}

/**
 * The webcam bubble over the scene: the live frame (cropped through a cache canvas when
 * needed), or the last good frame while the live one drifts, masked to the bubble shape.
 */
export class WebcamOverlayLayer {
	readonly rootContainer = new Container();
	private readonly container = new Container();
	private readonly maskGraphics = new Graphics();
	private readonly shadowLayers: ShadowLayer[];
	private sprite: Sprite | null = null;
	private textureSource: MutableVideoTextureSource | null = null;
	private textureUsesStartupStaging = false;
	private frameCacheCanvas: HTMLCanvasElement | null = null;
	private frameCacheCtx: CanvasRenderingContext2D | null = null;
	private renderMode: WebcamRenderMode = "hidden";
	private layoutCache: WebcamLayoutCache | null = null;
	private readonly bubbleBox = createWebcamBubbleBox();

	constructor(
		private readonly webcam: WebcamSettings,
		private readonly outputWidth: number,
		private readonly outputHeight: number,
		private readonly stager: VideoFrameStager,
	) {
		this.shadowLayers = createShadowLayers(this.rootContainer, WEBCAM_SHADOW_LAYER_PROFILES);
		this.rootContainer.addChild(this.container);
		this.rootContainer.visible = false;
		this.container.addChild(this.maskGraphics);
		this.container.mask = this.maskGraphics;
	}

	/** Lays the bubble out for `referenceTimeSeconds` of the recording at the camera's zoom. */
	update(
		referenceTimeSeconds: number,
		source: ExportWebcamSource | null,
		cameraScale: number,
	): void {
		const { webcam } = this;
		if (!webcam?.enabled || !isWebcamVisibleAtSourceTime(webcam, referenceTimeSeconds)) {
			this.rootContainer.visible = false;
			this.layoutCache = null;
			this.setRenderMode("hidden");
			return;
		}

		const liveSource = source?.liveSource ?? null;
		const liveSourceDimensions = liveSource
			? getWebcamSourceDimensions(liveSource)
			: { width: 0, height: 0 };
		const canUseLiveSource =
			!!source &&
			!!liveSource &&
			canUseLiveWebcamSource(
				source,
				liveSourceDimensions.width,
				liveSourceDimensions.height,
				referenceTimeSeconds,
			);
		const renderableSource = this.resolveRenderableWebcamSource(
			liveSource,
			liveSourceDimensions.width,
			liveSourceDimensions.height,
			canUseLiveSource,
		);

		if (!renderableSource) {
			this.rootContainer.visible = false;
			this.layoutCache = null;
			return;
		}

		this.ensureSprite(renderableSource.source, renderableSource.width, renderableSource.height);
		if (!this.sprite) {
			this.rootContainer.visible = false;
			return;
		}

		this.layoutBubble(
			renderableSource,
			liveSourceDimensions.width > 0 ? liveSourceDimensions.width : renderableSource.width,
			liveSourceDimensions.height > 0 ? liveSourceDimensions.height : renderableSource.height,
			cameraScale,
		);
	}

	/** Hides the bubble (gap frames). */
	hide(): void {
		this.rootContainer.visible = false;
	}

	/** Adds the textures to destroy once the Pixi application is gone. */
	collectTextures(textures: Set<Texture>): void {
		for (const sprite of [this.sprite, ...this.shadowLayers.map((layer) => layer.sprite)]) {
			if (sprite?.texture) textures.add(sprite.texture);
		}
	}

	/** Forgets the sprites (their textures are destroyed by the renderer) and the frame cache. */
	dispose(): void {
		this.sprite = null;
		this.textureSource = null;
		this.textureUsesStartupStaging = false;
		this.frameCacheCanvas = null;
		this.frameCacheCtx = null;
		this.renderMode = "hidden";
		this.layoutCache = null;
	}

	private layoutBubble(
		renderableSource: WebcamRenderSource,
		aspectSourceWidth: number,
		aspectSourceHeight: number,
		cameraScale: number,
	): void {
		const { webcam } = this;
		const box = layoutWebcamBubble(
			webcam,
			getWebcamBubbleHeightPercent(webcam, aspectSourceWidth, aspectSourceHeight),
			this.outputWidth,
			this.outputHeight,
			cameraScale || 1,
			this.bubbleBox,
		);
		const shadowStrength = getWebcamShadowStrength(webcam.shadow ?? 0);

		this.rootContainer.visible = true;

		const nextLayout: WebcamLayoutCache = {
			sourceWidth: renderableSource.width,
			sourceHeight: renderableSource.height,
			width: box.width,
			height: box.height,
			positionX: box.x,
			positionY: box.y,
			radius: box.radius,
			shadowStrength,
			mirror: webcam.mirror,
		};

		if (!this.layoutCache || !hasSameLayout(this.layoutCache, nextLayout)) {
			this.applyLayout(nextLayout);
		}
	}

	private ensureSprite(
		source: CanvasImageSource | VideoFrame,
		sourceWidth: number,
		sourceHeight: number,
	): void {
		const resolvedSource =
			typeof VideoFrame !== "undefined" && source instanceof VideoFrame
				? this.stager.stageForTexture(source, "webcam", sourceWidth, sourceHeight)
				: source;
		const usesStartupStaging = resolvedSource !== source;

		if (!this.sprite) {
			const texture = createTextureFromSource(resolvedSource);
			this.sprite = new Sprite(texture);
			this.textureSource = texture.source as unknown as MutableVideoTextureSource;
			this.container.addChildAt(this.sprite, 0);
			this.textureUsesStartupStaging = usesStartupStaging;
		} else if (this.textureUsesStartupStaging !== usesStartupStaging) {
			this.textureSource = replaceSpriteTexture(this.sprite, resolvedSource);
			this.textureUsesStartupStaging = usesStartupStaging;
		} else if (this.textureSource) {
			this.textureSource.resource = resolvedSource;
			this.textureSource.update();
		}

		this.rootContainer.visible = sourceWidth > 0 && sourceHeight > 0;
	}

	private setRenderMode(nextMode: WebcamRenderMode): void {
		if (this.renderMode === nextMode) {
			return;
		}

		if (nextMode === "cached") {
			console.log("[FrameRenderer] Webcam export source fell back to the last synced frame");
		} else if (this.renderMode === "cached" && nextMode === "live") {
			console.log("[FrameRenderer] Webcam export source resynchronized");
		}

		this.renderMode = nextMode;
	}

	private ensureFrameCache(width: number, height: number): boolean {
		const targetWidth = Math.max(1, Math.ceil(width));
		const targetHeight = Math.max(1, Math.ceil(height));

		if (
			this.frameCacheCanvas?.width === targetWidth &&
			this.frameCacheCanvas.height === targetHeight &&
			this.frameCacheCtx
		) {
			return true;
		}

		this.frameCacheCanvas = document.createElement("canvas");
		this.frameCacheCanvas.width = targetWidth;
		this.frameCacheCanvas.height = targetHeight;
		this.frameCacheCtx = configureHighQuality2DContext(this.frameCacheCanvas.getContext("2d"));

		return !!this.frameCacheCtx;
	}

	private refreshFrameCache(
		source: CanvasImageSource | VideoFrame,
		width: number,
		height: number,
	): boolean {
		const sourceRect = getWebcamCropSourceRect(this.webcam.cropRegion, width, height);
		if (!this.ensureFrameCache(sourceRect.sw, sourceRect.sh)) {
			return false;
		}

		if (!this.frameCacheCanvas || !this.frameCacheCtx) {
			return false;
		}

		this.frameCacheCtx.clearRect(
			0,
			0,
			this.frameCacheCanvas.width,
			this.frameCacheCanvas.height,
		);
		this.frameCacheCtx.drawImage(
			source,
			sourceRect.sx,
			sourceRect.sy,
			sourceRect.sw,
			sourceRect.sh,
			0,
			0,
			this.frameCacheCanvas.width,
			this.frameCacheCanvas.height,
		);
		return true;
	}

	private getCachedRenderSource(): WebcamRenderSource | null {
		if (
			!this.frameCacheCanvas ||
			this.frameCacheCanvas.width <= 0 ||
			this.frameCacheCanvas.height <= 0
		) {
			return null;
		}

		return {
			source: this.frameCacheCanvas,
			width: this.frameCacheCanvas.width,
			height: this.frameCacheCanvas.height,
			mode: "cached",
		};
	}

	private resolveRenderableWebcamSource(
		liveSource: CanvasImageSource | VideoFrame | null,
		liveSourceWidth: number,
		liveSourceHeight: number,
		canUseLiveSource: boolean,
	): WebcamRenderSource | null {
		const hasLiveSource =
			canUseLiveSource && liveSource && liveSourceWidth > 0 && liveSourceHeight > 0;
		if (hasLiveSource) {
			const needsCacheBackedSource =
				!isWebcamCropRegionDefault(this.webcam.cropRegion) ||
				(typeof HTMLVideoElement !== "undefined" && liveSource instanceof HTMLVideoElement);

			if (needsCacheBackedSource) {
				this.refreshFrameCache(liveSource, liveSourceWidth, liveSourceHeight);
				const cachedSource = this.getCachedRenderSource();
				if (cachedSource) {
					this.setRenderMode("live");
					return cachedSource;
				}
			}

			this.setRenderMode("live");
			return {
				source: liveSource,
				width: liveSourceWidth,
				height: liveSourceHeight,
				mode: "live",
			};
		}

		const cachedSource = this.getCachedRenderSource();
		if (cachedSource) {
			this.setRenderMode("cached");
			return cachedSource;
		}

		this.setRenderMode("hidden");
		return null;
	}

	private applyLayout(nextLayout: WebcamLayoutCache): void {
		if (!this.sprite) {
			return;
		}

		this.rootContainer.position.set(nextLayout.positionX, nextLayout.positionY);

		applyCoverLayoutToSprite(
			this.sprite,
			nextLayout.sourceWidth,
			nextLayout.sourceHeight,
			nextLayout.width,
			nextLayout.height,
			nextLayout.mirror,
		);

		this.maskGraphics.clear();
		drawSquircleOnGraphics(this.maskGraphics, {
			x: 0,
			y: 0,
			width: nextLayout.width,
			height: nextLayout.height,
			radius: nextLayout.radius,
		});
		this.maskGraphics.fill({ color: 0xffffff });

		layoutWebcamShadowLayers(
			this.shadowLayers,
			nextLayout.width,
			nextLayout.height,
			nextLayout.radius,
			nextLayout.shadowStrength,
		);

		this.layoutCache = { ...nextLayout };
	}
}
