import { type Application, type Filter, Texture, UPDATE_PRIORITY } from "pixi.js";
import { clampMediaTimeToDuration } from "@/lib/mediaTiming";
import { destroyPixiApplication, setPixiApplicationIdle } from "@/lib/pixiApplicationLifecycle";
import { getCursorOverlayConfig } from "@/lib/scene/compositor/cursorLayer";
import { createScenePixiApplication } from "@/lib/scene/compositor/pixiRenderer";
import { SceneCompositor, type SceneMaskRect } from "@/lib/scene/compositor/SceneCompositor";
import { PixiCursorOverlay } from "@/lib/scene/cursor/cursorRenderer";
import { prepareAnnotationMasks } from "@/lib/scene/frame/annotationMask";
import { isColorGradeActive } from "@/lib/scene/frame/colorGrade";
import { ColorGradePass } from "@/lib/scene/frame/colorGradePass";
import { AnnotationMaskPasses, getMaskFrameGeometry } from "@/lib/scene/frame/maskPass";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { CursorViewportRect } from "@/lib/scene/model/cursorViewport";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { type CursorSettings, DEFAULT_SCENE_SETTINGS } from "@/lib/scene/sceneSettings";
import { PreviewCameraDriver } from "./previewCameraDriver";
import { PreviewCursorStyle } from "./previewCursorStyle";
import {
	PreviewFrameComposer,
	type PreviewFrameHooks,
	type PreviewFrameScene,
} from "./previewFrameComposer";
import {
	applyVolume,
	changed,
	colorGradeChanged,
	cursorStyleChanged,
	type PreviewSceneInputs,
	pausedFrameChanged,
	readinessChanged,
	stageLayoutChanged,
	suspensionChanged,
	timelineChanged,
	wakeChanged,
	zoomBlurAmountChanged,
} from "./previewSceneInputs";
import {
	type ClipPlayback,
	type PreviewTransportEvents,
	type PreviewTransportTarget,
	startPreviewTransport,
} from "./previewTransport";
import { PreviewVideoSource } from "./previewVideoSource";
import { syncSpotlightLayer } from "./spotlightLayer";

/**
 * The preview renders on demand. After the last scene-affecting event the ticker
 * keeps running for this long (covering decoder/texture latency), then sleeps.
 */
const PREVIEW_RENDER_WAKE_GRACE_MS = 250;
const NO_FILTERS: readonly Filter[] = [];
const NO_CLIPS: ClipRegion[] = [];

/** What the engine updates outside the Pixi scene (DOM layers around the canvas). */
export interface PreviewSceneHooks extends PreviewFrameHooks {
	/** A layout pass sized the stage (`width`) and the video rect. */
	onLayout: (width: number, maskRect: SceneMaskRect) => void;
}

/** Renderer lifecycle events, for React state. */
export interface PreviewMountEvents {
	onReady: (ready: boolean) => void;
	/** The cursor overlay joined the scene (its assets were rasterized). */
	onCursorOverlay: () => void;
	onError: (message: string) => void;
}

type Inputs = PreviewSceneInputs;

function toRendererErrorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	return "Unknown renderer init error";
}

function updateVideoTexture(compositor: SceneCompositor | null) {
	const videoTextureSource = compositor?.videoSprite?.texture?.source as
		| { update?: () => void }
		| undefined;
	videoTextureSource?.update?.();
}

/**
 * The editor preview's Pixi scene: the application and its on-demand ticker, the shared
 * SceneCompositor (camera, video layer, cursor layer), the annotation mask and colour
 * grade passes, and the playback state each frame is composed from. React hands it each
 * commit's props through `setInputs` and keeps the DOM layers; nothing here re-renders.
 */
export class PreviewSceneEngine implements PreviewFrameScene, PreviewTransportTarget {
	app: Application | null = null;
	compositor: SceneCompositor | null = null;
	cursorOverlay: PixiCursorOverlay | null = null;
	transport: ClipPlayback | null = null;
	readonly videoSource = new PreviewVideoSource();
	video: HTMLVideoElement | null = null;
	spotlightLayer: HTMLDivElement | null = null;

	// The clock: a commit sets it, the transport advances it between commits.
	/** Timeline time in seconds. */
	timelineTime = 0;
	/** Source media time in milliseconds. */
	sourceTimeMs = 0;
	isPlaying = false;
	isSeeking = false;
	/** The next frame composes exactly (after a seek, a layout or a paused edit). */
	snapPausedFrame = false;
	/** The video rect on the stage (the mask), with its size in render pixels. */
	baseMask: CursorViewportRect = { x: 0, y: 0, width: 0, height: 0 };
	lockedVideoDimensions: { width: number; height: number } | null = null;
	readonly hooks: PreviewSceneHooks = {
		onSceneTransform: () => undefined,
		renderKeystrokes: () => undefined,
		onLayout: () => undefined,
	};
	/** The project's camera, built from the inputs (timeline or spring; see cameraDriver). */
	readonly cameraDriver = new PreviewCameraDriver();

	/** The props last applied (null before the first commit). */
	private inputs: Inputs | null = null;
	/** The element the canvas fills (the stage size). */
	private container: HTMLDivElement | null = null;
	/** The stage the last layout fitted the scene into; only `layoutStage` writes it. */
	private laidOutStageSize = { width: 0, height: 0 };
	private colorGradePass: ColorGradePass | null = null;
	private annotationMaskPasses: AnnotationMaskPasses | null = null;
	private renderAwakeUntil = 0;
	private readonly composer = new PreviewFrameComposer(this);
	private resizeObserver: ResizeObserver | null = null;
	private readonly layoutOnResize = () => this.layout();
	private readonly cursorStyler = new PreviewCursorStyle(
		() => this.cursorOverlay,
		() => this.requestPausedFrameRefresh(),
	);

	/** The stage size in CSS pixels, as the last layout pass set it. */
	get stageSize(): { readonly width: number; readonly height: number } {
		return this.laidOutStageSize;
	}

	/** The committed clip list (the transport plays over it). */
	get clipRegions(): ClipRegion[] {
		return this.inputs?.timeline.clipRegions ?? NO_CLIPS;
	}

	/** The committed cursor style (the one the overlay first rasterizes). */
	get cursorStyle(): CursorSettings["style"] {
		return this.settings.cursor.style;
	}

	private get settings() {
		return this.inputs?.settings ?? DEFAULT_SCENE_SETTINGS;
	}

	/** The committed selected zoom region, if any. */
	selectedZoomRegion(): ZoomRegion | null {
		const inputs = this.inputs;
		const selectedId = inputs?.selectedZoomId;
		if (!inputs || !selectedId) return null;
		return inputs.timeline.zoomRegions.find((region) => region.id === selectedId) ?? null;
	}

	/**
	 * Takes one React commit's props and reacts only to what changed since the last ones
	 * (previewSceneInputs says what counts as a change; the first commit changes everything).
	 * The phases run in this order because each reads what an earlier one wrote:
	 * 1. the settings and the clock (then the camera and the volume): the compositor lays out
	 *    and filters with the new settings; a resume seeks to the committed source time and
	 *    resumes media if playing;
	 * 2. the stage: the camera comes to rest before the commit's one layout (the webcam bubble is
	 *    laid out for the applied zoom), and the layout precedes the frame a suspend draws;
	 * 3. suspend or resume for an export: draws the frame as laid out, before this commit's edits
	 *    reset the blur and filters (the order the preview effects always had);
	 * 4. scene edits the ticker does not pick up by itself (blur and filter state, cursor springs);
	 * 5. a new source rewinds the video after the resume seek and after the layout locked the
	 *    old video's size; then the cursor style (its load refreshes on its own);
	 * 6. the paused-frame refresh, or else a wake, last: once, seeing the commit's playing state.
	 */
	setInputs(next: Inputs) {
		const prev = this.inputs;
		this.inputs = next;
		this.composer.setInputs(next);
		this.applyClock(prev, next);
		const cameraRebuilt = this.cameraDriver.update(next.settings, next.timeline);
		if (changed(prev, next, "volume")) applyVolume(this.video, next.volume);
		this.applyStage(prev, next);
		if (next.pixiReady && suspensionChanged(prev, next)) this.applySuspension(next);
		this.applySceneEdits(prev, next);
		if (changed(prev, next, "videoPath")) this.resetForNewSource();
		if (cursorStyleChanged(prev, next)) {
			this.cursorStyler.apply(next.pixiReady ? next.settings.cursor : null);
		}
		if (cameraRebuilt || pausedFrameChanged(prev, next)) {
			this.requestPausedFrameRefresh();
		} else if (wakeChanged(prev, next)) {
			this.wake();
		}
	}

	/** The transport writes the clock between commits; only a new committed value replaces it. */
	private applyClock(prev: Inputs | null, next: Inputs) {
		if (changed(prev, next, "settings")) this.compositor?.updateSettings(next.settings);
		// Also keyed on the error handler, as the effect this replaced was.
		if (changed(prev, next, "onError") || changed(prev, next, "timelineTime")) {
			this.timelineTime = next.timelineTime;
		}
		if (changed(prev, next, "sourceTime")) this.sourceTimeMs = next.sourceTime * 1000;
		if (timelineChanged(prev, next, "clipRegions")) this.transport?.refresh();
		if (changed(prev, next, "isPlaying")) this.isPlaying = next.isPlaying;
	}

	/**
	 * Once the renderer and the video are ready, and on every stage layout change while they are:
	 * a camera at rest, and an exact next frame that applies the current zoom (layout must never
	 * stop playback). One layout for a geometry change, readiness or a suspend/resume; resize
	 * tracking while ready.
	 */
	private applyStage(prev: Inputs | null, next: Inputs) {
		const layoutChanged = stageLayoutChanged(prev, next);
		const readiness = readinessChanged(prev, next);
		const ready = next.pixiReady && next.videoReady;
		const settle = ready && (layoutChanged || readiness);
		if (settle) {
			this.resetMotion();
			this.snapPausedFrame = true;
		}
		if (layoutChanged || settle || (next.pixiReady && suspensionChanged(prev, next))) {
			this.layout();
		}
		if (layoutChanged || readiness) this.observeResize(ready);
	}

	/** Stops the renderer while an export runs and resumes it at the current time. */
	private applySuspension(next: Inputs) {
		const media = [next.backgroundVideo.current, next.webcamVideo.current];
		if (next.suspended) {
			this.suspend(media);
		} else {
			this.resume(media);
		}
	}

	private applySceneEdits(prev: Inputs | null, next: Inputs) {
		if (timelineChanged(prev, next, "cursorTelemetry")) {
			// A paused frame keeps its smoothed cursor; drop it so edited telemetry
			// (end freeze, loop) shows without seeking.
			this.cursorOverlay?.reset();
		}
		// A new renderer or blur amount starts from no blur (re-attaching the filters).
		if (
			(changed(prev, next, "pixiReady") && next.pixiReady) ||
			zoomBlurAmountChanged(prev, next)
		) {
			this.resetZoomMotionBlur();
		} else if (colorGradeChanged(prev, next)) {
			this.syncVideoFilters();
		}
	}

	/**
	 * Keep the Pixi ticker running for a short grace period. The ticker otherwise
	 * sleeps while paused and idle, so anything that can change the composed frame
	 * (seeks, media data, layout, scene edits) must call this. Waking also restarts
	 * Pixi's global system ticker (renderable GC, hover refresh), which sleeps with it.
	 */
	wake() {
		this.renderAwakeUntil = Math.max(
			this.renderAwakeUntil,
			performance.now() + PREVIEW_RENDER_WAKE_GRACE_MS,
		);
		const app = this.app;
		const ticker = app?.ticker;
		if (!app || !ticker || this.inputs?.suspended || ticker.started) return;
		setPixiApplicationIdle(app, false);
		ticker.start();
	}

	/** Requests one exact composition after an output-affecting edit while paused. */
	private requestPausedFrameRefresh() {
		if (!this.isPlaying) {
			this.snapPausedFrame = true;
		}
		this.wake();
	}

	composeNow() {
		this.app?.ticker.update();
	}

	reportPlaybackError(message: string) {
		this.inputs?.onError(message);
	}

	/** The video layer's filters (idle blur filters are detached; see SceneCompositor). */
	private syncVideoFilters() {
		const compositor = this.compositor;
		if (!compositor) return;
		const gradeActive = isColorGradeActive(this.settings.frame.colorGrade);
		if (gradeActive && !this.colorGradePass) {
			this.colorGradePass = new ColorGradePass();
		}
		compositor.syncVideoFilters(
			this.annotationMaskPasses?.filters ?? NO_FILTERS,
			gradeActive ? (this.colorGradePass?.filter ?? null) : null,
		);
	}

	/** Zeroes the zoom blur (a new blur amount or renderer) and re-attaches the filters. */
	private resetZoomMotionBlur() {
		const compositor = this.compositor;
		if (!compositor) return;
		compositor.resetZoomMotionBlur();
		this.syncVideoFilters();
	}

	/** Puts the camera, the cursor and the zoom blur at rest (new media or layout). */
	private resetMotion() {
		this.compositor?.resetCamera();
		this.cursorOverlay?.reset();
		this.compositor?.resetZoomMotionBlur();
	}

	syncAnnotationMasks() {
		const app = this.app;
		const compositor = this.compositor;
		const inputs = this.inputs;
		if (!app || !compositor || !inputs) return;
		const masks = prepareAnnotationMasks(
			inputs.timeline.annotationRegions,
			this.timelineTime * 1000,
			getMaskFrameGeometry(app.screen, this.baseMask, compositor.camera),
		);
		if (masks.length > 0) this.annotationMaskPasses ??= new AnnotationMaskPasses();
		this.annotationMaskPasses?.update(masks, app.screen);
		syncSpotlightLayer(this.spotlightLayer, masks, app.screen);
		this.syncVideoFilters();
	}

	updateColorGrade(timeMs: number) {
		const app = this.app;
		if (app) this.colorGradePass?.update(this.settings.frame.colorGrade, app.screen, timeMs);
	}

	private syncMotionBlurQuality() {
		const app = this.app;
		const compositor = this.compositor;
		if (!app || !compositor) return;

		const filterResolution = Math.max(
			1,
			app.renderer.resolution || window.devicePixelRatio || 1,
		);
		const stageWidth = Math.max(1, this.stageSize.width || app.screen.width);
		const stageHeight = Math.max(1, this.stageSize.height || app.screen.height);

		compositor.setBlurFilterResolution(filterResolution);
		this.cursorOverlay?.setFilterResolution(filterResolution);
		compositor.setFilterArea(stageWidth, stageHeight);
	}

	/** Source video size, locked on the first layout to prevent resize issues. */
	private lockVideoDimensions(video: HTMLVideoElement) {
		if (!this.lockedVideoDimensions && video.videoWidth > 0 && video.videoHeight > 0) {
			this.lockedVideoDimensions = { width: video.videoWidth, height: video.videoHeight };
		}
		return {
			videoWidth: this.lockedVideoDimensions?.width || video.videoWidth,
			videoHeight: this.lockedVideoDimensions?.height || video.videoHeight,
		};
	}

	/** Lays the scene out for the container and video size, then wakes the renderer. */
	private layout() {
		const container = this.container;
		const app = this.app;
		const compositor = this.compositor;
		const video = this.video;
		const inputs = this.inputs;
		if (!container || !app || !compositor?.videoSprite || !video || !inputs) {
			return;
		}
		this.layoutStage(container, app, compositor, video, inputs);
		this.wake();
	}

	private layoutStage(
		container: HTMLElement,
		app: Application,
		compositor: SceneCompositor,
		video: HTMLVideoElement,
		inputs: Inputs,
	) {
		const { videoWidth, videoHeight } = this.lockVideoDimensions(video);
		const width = container.clientWidth;
		const height = container.clientHeight;
		// A frame switch waits for its chrome (one decode) instead of stretching the old one.
		if (!videoWidth || !videoHeight || !width || !height) return;
		if (!compositor.layout(width, height, videoWidth, videoHeight, true)) return;

		app.renderer.resize(width, height);
		app.canvas.style.width = "100%";
		app.canvas.style.height = "100%";
		this.laidOutStageSize = compositor.stageSize;
		this.syncMotionBlurQuality();
		const maskRect = compositor.maskRect;
		const renderResolution = app.renderer.resolution || window.devicePixelRatio || 1;
		this.baseMask = {
			...maskRect,
			renderWidth: maskRect.width * renderResolution,
			renderHeight: maskRect.height * renderResolution,
		};
		this.hooks.onLayout(width, maskRect);

		// Layout updates the media geometry, not the composed camera pose.
		// In particular, a ResizeObserver notification while paused must not
		// replace the exported spring position with an unzoomed frame.
		inputs.updateFocusOverlay(this.selectedZoomRegion());
		inputs.layoutWebcamBubble(compositor.camera.appliedScale || 1);
	}

	/**
	 * Creates the Pixi application in `container` and the compositor in it; the cursor
	 * overlay joins once `cursorAssetsReady` resolves true. Returns the teardown.
	 */
	mount(
		container: HTMLDivElement,
		cursorAssetsReady: Promise<boolean>,
		events: PreviewMountEvents,
	): () => void {
		this.container = container;
		const mount = { active: true, app: null as Application | null };
		this.createRenderer(container, cursorAssetsReady, events, mount).catch((error) => {
			if (!mount.active) return;
			console.error("Failed to initialize preview renderer:", error);
			events.onError(toRendererErrorMessage(error));
		});

		return () => {
			mount.active = false;
			this.observeResize(false);
			this.cursorStyler.cancel();
			events.onReady(false);
			if (this.cursorOverlay) {
				this.cursorOverlay.destroy();
				this.cursorOverlay = null;
			}
			this.compositor?.destroy();
			this.colorGradePass?.destroy();
			this.annotationMaskPasses?.destroy();
			this.colorGradePass = null;
			this.annotationMaskPasses = null;
			destroyPixiApplication(mount.app, "preview renderer");
			this.app = null;
			this.compositor = null;
		};
	}

	private async createRenderer(
		container: HTMLDivElement,
		cursorAssetsReady: Promise<boolean>,
		events: PreviewMountEvents,
		mount: { active: boolean; app: Application | null },
	) {
		const { app } = await createScenePixiApplication("preview", ["webgl", "webgpu"], {
			width: container.clientWidth,
			height: container.clientHeight,
			backgroundAlpha: 0,
			antialias: true,
			failIfMajorPerformanceCaveat: false,
			resolution: window.devicePixelRatio || 1,
			autoDensity: true,
			autoStart: true,
			sharedTicker: false,
		});
		mount.app = app;
		app.ticker.maxFPS = 60;

		if (!mount.active) {
			destroyPixiApplication(app, "unmounted preview renderer");
			return;
		}

		this.app = app;
		container.appendChild(app.canvas);
		this.sleepWhenIdle(app);
		this.wake();

		// The camera, the video layer and the cursor layer, composed as the export does
		// (the mask clips the whole video layer; blur filters attach only while they blur).
		const compositor = new SceneCompositor(this.settings, {
			zoomMotionBlur: true,
			// A raster that lands lays the scene out again: a held frame switch applies then.
			onDeviceFrameRasterized: () => {
				this.layout();
				this.wake();
			},
		});
		this.compositor = compositor;
		app.stage.addChild(compositor.cameraContainer);
		this.syncMotionBlurQuality();

		this.cursorOverlay = null;
		events.onReady(true);

		// Cursor overlay - rendered above the masked video so it can sit in front
		// of the content without getting clipped. It joins the scene once its
		// assets are rasterized.
		if (!(await cursorAssetsReady) || !mount.active || this.app !== app) {
			return;
		}
		const cursorOverlay = new PixiCursorOverlay({
			...getCursorOverlayConfig(this.settings.cursor),
			minViewportScale: 0,
		});
		this.cursorOverlay = cursorOverlay;
		cursorOverlay.setFilterResolution(app.renderer.resolution || window.devicePixelRatio || 1);
		compositor.cursorContainer.addChild(cursorOverlay.container);
		events.onCursorOverlay();
	}

	/**
	 * Render on demand: runs after Pixi's own render listener, so the frame that settles
	 * the scene is still drawn before the ticker sleeps. Pixi's global system ticker sleeps
	 * with it (see pixiSystemTickerGate).
	 */
	private sleepWhenIdle(app: Application) {
		const ticker = app.ticker;
		const sleepWhenIdle = () => {
			if (this.inputs?.suspended) return;
			if (
				this.isPlaying ||
				this.video?.seeking ||
				performance.now() < this.renderAwakeUntil
			) {
				return;
			}
			ticker.stop();
			setPixiApplicationIdle(app, true);
		};
		ticker.add(sleepWhenIdle, undefined, UPDATE_PRIORITY.UTILITY);
	}

	/**
	 * Stops rendering (an export is running) after drawing the current frame once; the
	 * commit laid the scene out just before.
	 */
	private suspend(media: readonly (HTMLMediaElement | null)[]) {
		const app = this.app;
		if (!app?.ticker) return;
		app.ticker.stop();
		setPixiApplicationIdle(app, true);
		for (const element of media) element?.pause();
		updateVideoTexture(this.compositor);
		app.render();
	}

	/**
	 * Resumes rendering at the current source time (the commit laid the scene out just
	 * before); playing media resumes too.
	 */
	private resume(media: readonly (HTMLMediaElement | null)[]) {
		if (!this.app?.ticker) return;
		this.wake();
		const video = this.video;
		if (video) {
			const targetTime = clampMediaTimeToDuration(
				this.sourceTimeMs / 1000,
				Number.isFinite(video.duration) ? video.duration : null,
			);
			if (Math.abs(video.currentTime - targetTime) > 0.001) {
				try {
					video.currentTime = targetTime;
				} catch {
					// no-op
				}
			}
		}
		updateVideoTexture(this.compositor);
		requestAnimationFrame(() => {
			this.app?.render();
		});
		if (this.isPlaying) {
			for (const element of media) element?.play().catch(() => undefined);
		}
	}

	/** A new source video: back to its start, with a fresh camera and video size. */
	private resetForNewSource() {
		const video = this.video;
		if (!video) return;
		video.pause();
		video.currentTime = 0;
		this.composer.forgetContentTime();
		this.snapPausedFrame = true;
		this.lockedVideoDimensions = null;
	}

	/**
	 * Shows the loaded source video in the scene and starts its transport. Returns the
	 * teardown, or undefined while the renderer or the video is not ready.
	 */
	attachVideo(events: PreviewTransportEvents) {
		const video = this.video;
		const compositor = this.compositor;
		if (!video || !this.app || !compositor) return undefined;
		if (video.videoWidth === 0 || video.videoHeight === 0) return undefined;

		const videoTexture = Texture.from(this.videoSource.getSource());
		compositor.attachVideo(videoTexture);
		if (this.cursorOverlay) {
			compositor.cursorContainer.addChild(this.cursorOverlay.container);
		}

		compositor.resetCamera();

		this.layout();
		video.pause();

		const stopTransport = startPreviewTransport(this, video, events);
		return () => {
			stopTransport();
			compositor.detachVideo();
			if (!videoTexture.destroyed) videoTexture.destroy(false);
			this.videoSource.suspend();
		};
	}

	/** Composes a frame on every tick (the ticker sleeps when idle). Returns the teardown. */
	startComposing() {
		const app = this.app;
		const compositor = this.compositor;
		if (!app || !compositor?.videoSprite) return undefined;
		const tick = this.composer.tick;
		this.composer.setCompositor(compositor);
		app.ticker.add(tick);
		this.wake();
		return () => {
			if (app?.ticker) {
				app.ticker.remove(tick);
			}
		};
	}

	/** Lays the scene out again whenever the container resizes (`active`), or stops. */
	private observeResize(active: boolean) {
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		const container = this.container;
		if (!active || !container || typeof ResizeObserver === "undefined") return;
		this.resizeObserver = new ResizeObserver(this.layoutOnResize);
		this.resizeObserver.observe(container);
	}
}
