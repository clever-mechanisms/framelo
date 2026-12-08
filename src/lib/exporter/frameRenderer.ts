import { type Application, Container, type Texture } from "pixi.js";
import { destroyPixiApplication } from "@/lib/pixiApplicationLifecycle";
import { getCursorOverlayConfig } from "@/lib/scene/compositor/cursorLayer";
import {
	createScenePixiApplication,
	type ScenePixiApplication,
} from "@/lib/scene/compositor/pixiRenderer";
import { SceneCompositor } from "@/lib/scene/compositor/SceneCompositor";
import { preloadCursorAssets } from "@/lib/scene/cursor/cursorAssets";
import { PixiCursorOverlay } from "@/lib/scene/cursor/cursorRenderer";
import type { FrameTimeline } from "@/lib/scene/editTimeline";
import { hasVisibleCaptions } from "@/lib/scene/model/captions";
import type { SceneSettings } from "@/lib/scene/sceneSettings";
import { AnnotationSpriteLayer } from "./frameRenderer/annotationSpriteLayer";
import { ExportBackgroundLayer } from "./frameRenderer/backgroundLayer";
import { CaptionOverlayLayer } from "./frameRenderer/captionOverlayLayer";
import { ExportCamera } from "./frameRenderer/exportCamera";
import { ExportFrameOutput } from "./frameRenderer/exportFrameOutput";
import { RecordingLayer } from "./frameRenderer/recordingLayer";
import type { VideoShadowLayout } from "./frameRenderer/shadowLayers";
import { VideoFrameStager } from "./frameRenderer/videoFrameStaging";
import { WebcamOverlayLayer } from "./frameRenderer/webcamOverlayLayer";
import { ExportWebcamSource } from "./frameRenderer/webcamSource";
import { KeystrokeOverlayLayer } from "./keystrokeOverlayLayer";
import type { ExportRenderBackend } from "./types";

interface FrameRenderConfig {
	timelineEffects?: boolean;
	width: number;
	height: number;
	preferredRenderBackend?: ExportRenderBackend;
	/** Everything about how the scene looks; the timeline says what happens when. */
	settings: SceneSettings;
	/** The edit as the export draws it (its clips map timeline time to cursor time). */
	timeline: FrameTimeline;
	webcamUrl?: string | null;
	videoWidth: number;
	videoHeight: number;
	previewWidth?: number;
	previewHeight?: number;
}

/** The Pixi scene `initialize` builds, back to front. */
interface ExportScene {
	app: Application;
	/** Turns decoded frames into texture sources. */
	stager: VideoFrameStager;
	/** The wallpaper under the scene. */
	background: ExportBackgroundLayer;
	/** The camera, the video layer and the cursor, shared with the preview. */
	compositor: SceneCompositor;
	recording: RecordingLayer;
	/** Annotations inside the camera; they zoom with the recording. */
	annotations: AnnotationSpriteLayer;
	cursor: PixiCursorOverlay | null;
	/** Holds the webcam, the captions and the keystrokes over the camera. */
	overlayContainer: Container;
	webcamOverlay: WebcamOverlayLayer;
	webcamSource: ExportWebcamSource | null;
	captions: CaptionOverlayLayer;
	keystrokes: KeystrokeOverlayLayer | null;
}

function createExportCanvas(width: number, height: number): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;

	try {
		const exportCanvas = canvas as HTMLCanvasElement & {
			colorSpace?: string;
		};
		if ("colorSpace" in exportCanvas) {
			exportCanvas.colorSpace = "srgb";
		}
	} catch (error) {
		console.warn("[FrameRenderer] colorSpace not supported on this platform:", error);
	}
	return canvas;
}

/** Whether the cursor images loaded; the export continues without the cursor otherwise. */
async function preloadExportCursor(settings: SceneSettings): Promise<boolean> {
	try {
		await preloadCursorAssets(settings.cursor.style);
		return true;
	} catch (error) {
		console.warn(
			"[FrameRenderer] Native cursor assets are unavailable; continuing export without cursor overlay.",
			error,
		);
		return false;
	}
}

// Renders video frames with all effects directly into a GPU-backed Pixi scene for export.
export class FrameRenderer {
	private scene: ExportScene | null = null;
	private rendererBackend: ExportRenderBackend = "webgl";
	/** Which canvas the encoder reads: the scene, or its blur annotation composite. */
	private readonly output: ExportFrameOutput;
	private readonly camera: ExportCamera;
	private readonly config: FrameRenderConfig;
	private currentVideoTime = 0;

	constructor(config: FrameRenderConfig) {
		this.config = config;
		this.output = new ExportFrameOutput(
			config.timeline.annotationRegions,
			config.width,
			config.height,
		);
		this.camera = new ExportCamera(config.settings, config.timeline);
	}

	async initialize(): Promise<void> {
		const cursorOverlayEnabled = await preloadExportCursor(this.config.settings);
		const application = await this.createPixiApplication(
			createExportCanvas(this.config.width, this.config.height),
		);
		this.rendererBackend = application.backend;
		let scene: ExportScene;
		try {
			scene = this.buildScene(application, cursorOverlayEnabled);
		} catch (error) {
			destroyPixiApplication(application.app, "export renderer");
			throw error;
		}
		this.scene = scene;

		await scene.background.setup();
		await this.setupWebcamSource(scene);

		await scene.annotations.preloadAssets();
		scene.captions.setup();
		scene.recording.setupEffects();

		console.log(`[FrameRenderer] Export renderer backend: ${this.rendererBackend}`);
	}

	private createPixiApplication(canvas: HTMLCanvasElement): Promise<ScenePixiApplication> {
		// WebGPU is opt-in. Chromium exposes navigator.gpu, but Pixi's WebGPU
		// bind-group path can crash mid-render with
		// "Cannot read properties of undefined (reading '_resourceType')", which is only
		// recoverable by restarting the whole export on a different backend.
		return createScenePixiApplication(
			"export",
			this.config.preferredRenderBackend === "webgpu"
				? ["webgpu", "webgl"]
				: ["webgl", "webgpu"],
			{
				canvas,
				width: this.config.width,
				height: this.config.height,
				backgroundAlpha: 0,
				antialias: true,
				failIfMajorPerformanceCaveat: false,
				resolution: 1,
				autoDensity: true,
				autoStart: false,
				sharedTicker: false,
				powerPreference: "high-performance",
			},
		);
	}

	/** Creates the layers and stacks them on the stage (the media loads afterwards). */
	private buildScene(
		application: ScenePixiApplication,
		cursorOverlayEnabled: boolean,
	): ExportScene {
		const { app } = application;
		const { width, height, settings } = this.config;
		const stager = new VideoFrameStager(application.backend);
		const background = new ExportBackgroundLayer(
			{ width, height, frame: settings.frame, resolution: app.renderer.resolution },
			stager,
		);
		const compositor = new SceneCompositor(settings, {
			zoomMotionBlur: settings.zoomMotionBlur.amount > 0,
		});
		const overlayContainer = new Container();
		const annotations = new AnnotationSpriteLayer(
			this.config.timeline.annotationRegions,
			width,
			height,
		);
		const captions = new CaptionOverlayLayer(
			this.config.timeline.autoCaptions,
			this.config.timeline.autoCaptionSettings,
			width,
			height,
		);
		const webcamOverlay = new WebcamOverlayLayer(settings.webcam, width, height, stager);

		app.stage.addChild(background.container);
		app.stage.addChild(compositor.cameraContainer);
		app.stage.addChild(overlayContainer);

		const recording = new RecordingLayer(
			compositor,
			settings.frame,
			this.config.timeline.annotationRegions,
			width,
			height,
		);

		overlayContainer.addChild(webcamOverlay.rootContainer);
		compositor.cameraContainer.addChild(annotations.container);
		overlayContainer.addChild(captions.container);
		const keystrokes = this.createKeystrokeLayer();
		if (keystrokes) overlayContainer.addChild(keystrokes.container);

		const cursor = cursorOverlayEnabled
			? new PixiCursorOverlay(getCursorOverlayConfig(settings.cursor))
			: null;
		if (cursor) compositor.cursorContainer.addChild(cursor.container);

		return {
			app,
			stager,
			background,
			compositor,
			recording,
			annotations,
			cursor,
			overlayContainer,
			webcamOverlay,
			webcamSource: null,
			captions,
			keystrokes,
		};
	}

	private createKeystrokeLayer(): KeystrokeOverlayLayer | null {
		const { keystrokeOverlay, autoCaptions, autoCaptionSettings } = this.config.timeline;
		if (!keystrokeOverlay?.segments.length) {
			return null;
		}
		return new KeystrokeOverlayLayer(
			keystrokeOverlay,
			this.config.width,
			this.config.height,
			autoCaptionSettings &&
				autoCaptions &&
				hasVisibleCaptions(autoCaptionSettings, autoCaptions)
				? { cues: autoCaptions, settings: autoCaptionSettings }
				: null,
		);
	}

	private async setupWebcamSource(scene: ExportScene): Promise<void> {
		const webcamUrl = this.config.webcamUrl;
		if (!this.config.settings.webcam.enabled || !webcamUrl) return;

		scene.webcamSource = new ExportWebcamSource(webcamUrl, this.config.settings.webcam);
		await scene.webcamSource.open();
	}

	async renderFrame(
		videoFrame: VideoFrame | null,
		timestamp: number,
		cursorTimestamp = timestamp,
		_frameDurationUs?: number,
		backgroundTimelineTimestamp = timestamp,
	): Promise<void> {
		const scene = this.scene;
		if (!scene) {
			throw new Error("Renderer not initialized");
		}

		this.currentVideoTime = timestamp / 1_000_000;
		scene.compositor.cameraContainer.visible = videoFrame !== null;
		if (!videoFrame) {
			this.camera.advance(
				scene.compositor,
				backgroundTimelineTimestamp / 1000,
				cursorTimestamp / 1000,
			);
			if (scene.background.hasVideoSource()) {
				await scene.background.syncVideoFrame(backgroundTimelineTimestamp / 1_000_000);
			}
			this.renderGapFrame(scene);
			return;
		}

		const resolvedVideoSource = await scene.stager.detach(
			videoFrame,
			"scene",
			this.config.videoWidth,
			this.config.videoHeight,
		);
		scene.recording.upload(resolvedVideoSource, resolvedVideoSource !== videoFrame);

		if (!scene.compositor.isLaidOut || !scene.annotations.isReady) {
			await this.prepareLayout(scene);
		}

		// Bring the webcam and a video wallpaper to this frame's time.
		if (scene.webcamSource?.isActive) {
			await scene.webcamSource.sync(Math.max(0, this.currentVideoTime));
		}
		if (scene.background.hasVideoSource()) {
			await scene.background.syncVideoFrame(
				Math.max(0, backgroundTimelineTimestamp / 1_000_000),
			);
		}

		const timeMs = this.config.timelineEffects
			? backgroundTimelineTimestamp / 1000
			: timestamp / 1000;
		this.updateSceneForTime(scene, timeMs, cursorTimestamp / 1000);
		this.updateOverlays(scene, timeMs, timestamp, backgroundTimelineTimestamp);
		await this.renderOutput(scene, timeMs);
	}

	/** Gap frames show the background only, bypassing canvas annotation compositing too. */
	private renderGapFrame(scene: ExportScene): void {
		scene.webcamOverlay.hide();
		scene.captions.container.visible = false;
		if (scene.keystrokes) scene.keystrokes.container.visible = false;
		// Gap frames must bypass canvas annotation compositing as well as Pixi layers.
		this.output.resetToSceneCanvas();
		scene.app.render();
	}

	/** Lays the recording out once, then builds the annotation sprites inside it. */
	private async prepareLayout(scene: ExportScene): Promise<void> {
		if (!scene.compositor.isLaidOut) {
			await this.updateLayout(scene);
		}
		if (!scene.compositor.isLaidOut) {
			throw new Error("Renderer layout is unavailable");
		}
		if (!scene.annotations.isReady) {
			// Annotation sprites are positioned inside maskRect, so build them once layout exists.
			await scene.annotations.build(scene.compositor.maskRect);
		}
	}

	/** Cursor, camera, colour grade, mask passes and blur filters for this frame's time. */
	private updateSceneForTime(scene: ExportScene, timeMs: number, cursorTimeMs: number): void {
		const { compositor } = scene;
		if (scene.cursor) {
			scene.cursor.update(
				this.config.timeline.cursorTelemetry,
				cursorTimeMs,
				compositor.maskRect,
				this.config.settings.cursor.show,
				false,
			);
		}

		this.camera.advance(compositor, timeMs, cursorTimeMs);
		this.camera.apply(compositor, timeMs);
		scene.recording.updateEffects(scene.app.screen, timeMs);
	}

	/** Annotations, captions, keystrokes and the webcam for this frame, after the camera moved. */
	private updateOverlays(
		scene: ExportScene,
		timeMs: number,
		timestamp: number,
		backgroundTimelineTimestamp: number,
	): void {
		const cameraScale = scene.compositor.camera.appliedScale;
		scene.annotations.update(timeMs, cameraScale || 1);
		scene.captions.update(timestamp / 1000);
		// Keystrokes live on the timeline; the captions they avoid are timed in source time.
		scene.keystrokes?.update(backgroundTimelineTimestamp / 1000, timestamp / 1000);
		scene.webcamOverlay.update(this.currentVideoTime, scene.webcamSource, cameraScale);
	}

	private async renderOutput(scene: ExportScene, timeMs: number): Promise<void> {
		if (this.output.hasActiveBlurAnnotations(timeMs)) {
			this.renderSceneWithoutOverlays(scene);
			const { compositor } = scene;
			const context = await this.output.composeBlurAnnotations(
				scene.app.canvas,
				timeMs,
				scene.annotations.textScaleFactor,
				scene.annotations.renderAssets,
				compositor.camera,
				compositor.isLaidOut ? compositor.maskRect : undefined,
			);
			if (context) {
				scene.captions.drawTo(context);
				scene.keystrokes?.drawTo(context);
			}
			return;
		}

		this.output.resetToSceneCanvas();
		scene.app.render();
	}

	/** Renders the scene without the layers the blur composite draws over it afterwards. */
	private renderSceneWithoutOverlays(scene: ExportScene): void {
		const annotations = scene.annotations.container;
		const captions = scene.captions.container;
		const keystrokes = scene.keystrokes?.container;
		const annotationsVisible = annotations.visible;
		const captionsVisible = captions.visible;
		const keystrokesVisible = keystrokes?.visible ?? false;

		annotations.visible = false;
		captions.visible = false;
		if (keystrokes) keystrokes.visible = false;

		scene.app.render();

		annotations.visible = annotationsVisible;
		captions.visible = captionsVisible;
		if (keystrokes) keystrokes.visible = keystrokesVisible;
	}

	/** Lays the recording out on the output; resolves once its device frame chrome is drawn. */
	private updateLayout(scene: Pick<ExportScene, "compositor" | "recording">): Promise<void> {
		const { width, height, videoWidth, videoHeight } = this.config;
		const sceneLayout = scene.compositor.layout(width, height, videoWidth, videoHeight);
		if (!sceneLayout) return Promise.resolve();

		// The shadow follows the device frame's card; a MacBook frame bakes its own.
		const shadowShape = sceneLayout.shapes.decoration;
		const shadowLayout: VideoShadowLayout | null = shadowShape && {
			maskX: shadowShape.x,
			maskY: shadowShape.y,
			maskWidth: shadowShape.width,
			maskHeight: shadowShape.height,
			maskRadius: shadowShape.radius,
		};
		scene.recording.layOutShadow(shadowLayout);
		return sceneLayout.chromeReady;
	}

	getCanvas(): HTMLCanvasElement {
		if (!this.scene) {
			throw new Error("Renderer not initialized");
		}

		return this.output.getCanvas(this.scene.app.canvas);
	}

	getRendererBackend(): ExportRenderBackend {
		return this.rendererBackend;
	}

	destroy(): void {
		const scene = this.scene;
		this.scene = null;
		this.output.dispose();
		if (!scene) {
			return;
		}

		const texturesToDestroy = new Set<Texture>();
		scene.recording.collectTextures(texturesToDestroy);
		scene.annotations.collectTextures(texturesToDestroy);
		scene.background.collectTextures(texturesToDestroy);
		scene.webcamOverlay.collectTextures(texturesToDestroy);
		scene.captions.collectTextures(texturesToDestroy);

		scene.cursor?.destroy();
		scene.keystrokes?.destroy();
		scene.compositor.destroy();
		scene.background.releaseFilters();
		scene.recording.destroyEffects();

		destroyPixiApplication(scene.app, "export renderer");

		for (const texture of texturesToDestroy) {
			try {
				texture.destroy(true);
			} catch (error) {
				console.warn("[FrameRenderer] Failed to destroy texture during cleanup:", error);
			}
		}

		scene.recording.dispose();
		scene.annotations.dispose();
		scene.background.dispose();
		scene.webcamSource?.dispose();
		scene.webcamOverlay.dispose();
		scene.stager.dispose();
		scene.captions.dispose();
	}
}
