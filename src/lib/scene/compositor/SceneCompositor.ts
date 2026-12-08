import { Container, type Filter, Graphics, Rectangle, Sprite, type Texture } from "pixi.js";
import type { MotionBlurFilter } from "pixi-filters/motion-blur";
import { destroyPixiContainer } from "@/lib/pixiApplicationLifecycle";
import type { CameraRig } from "@/lib/scene/camera/cameraDriver";
import {
	createSceneCameraState,
	projectSceneCameraTarget,
	type SceneCameraMotion,
	type SceneCameraMotionSample,
	type SceneCameraPose,
	SceneCameraSprings,
	type SceneCameraState,
} from "@/lib/scene/camera/sceneCamera";
import type { SceneZoomTarget } from "@/lib/scene/camera/sceneMotion";
import type { ZoomTimeline } from "@/lib/scene/camera/zoomTimeline";
import {
	applyZoomTimelineFrame,
	writeZoomTimelineCameraState,
	type ZoomTimelineFrame,
} from "@/lib/scene/camera/zoomTimelineMotion";
import {
	applyZoomTransform,
	computeZoomTransform,
	createMotionBlurState,
	type MotionBlurState,
} from "@/lib/scene/camera/zoomTransform";
import { DeviceFrameChrome, type DeviceFrameSceneShapes } from "@/lib/scene/frame/deviceFrameLayer";
import {
	applySceneFrame,
	computePaddedLayout,
	getSceneFrameInsets,
	getSceneFrameShapes,
	type PaddedLayoutResult,
} from "@/lib/scene/frame/layoutUtils";
import type { ZoomBlurFilter } from "@/lib/scene/frame/zoomBlurFilter";
import type { CropRegion } from "@/lib/scene/model/framing";
import type { SceneSettings } from "@/lib/scene/sceneSettings";
import { buildVideoEffectsFilters, createZoomMotionBlurFilters } from "./videoEffects";

/** Below this a blur filter's strength counts as zero (it is detached). */
const BLUR_FILTER_EPSILON = 0.0001;

export interface SceneCompositorOptions {
	/** Create the zoom motion blur filters. The export skips them when its blur is off. */
	zoomMotionBlur: boolean;
	/** Runs when a device frame chrome raster lands, so a held layout can be applied. */
	onDeviceFrameRasterized?: () => void;
}

/** The recording's rect on the stage (before the camera), and the source crop it shows. */
export interface SceneMaskRect {
	x: number;
	y: number;
	width: number;
	height: number;
	sourceCrop: CropRegion;
}

/** A layout `SceneCompositor.layout` applied. */
export interface SceneLayout {
	layout: PaddedLayoutResult;
	shapes: DeviceFrameSceneShapes;
	/** Resolves once the device frame chrome on screen matches this layout. */
	chromeReady: Promise<void>;
}

/**
 * The Pixi scene the preview and the export share: the camera container, the video layer
 * (filtered by zoom motion blur, annotation masks and the colour grade) with the recording, its
 * mask, frame border and device frame chrome, and the cursor layer above it. It lays the
 * recording out on the stage and moves the camera once per composed frame. The rounded-rect
 * mask clips the filtered video layer, so the zoom blur stays inside the corners.
 *
 * Drivers add the camera container to their stage and their own layers around it (the preview
 * draws the background, shadows, webcam and captions in the DOM; the export draws them in Pixi).
 *
 *   cameraContainer
 *     device frame chrome, frame border   (added with the video)
 *     videoEffectsContainer               (blur, masks, grade; clipped by the mask)
 *       videoContainer → recording sprite
 *     cursorContainer
 *     mask
 */
export class SceneCompositor implements CameraRig {
	readonly cameraContainer = new Container();
	readonly videoEffectsContainer = new Container();
	readonly videoContainer = new Container();
	readonly cursorContainer = new Container();
	readonly zoomBlurFilter: ZoomBlurFilter | null = null;
	readonly motionBlurFilter: MotionBlurFilter | null = null;
	/** The camera pose last composed (overlays and masks follow it). */
	camera: SceneCameraState = createSceneCameraState();
	/** The stage the camera frames, from the last layout. */
	stageSize = { width: 0, height: 0 };
	/** The recording's rect on the stage, from the last layout. */
	maskRect: SceneMaskRect = {
		x: 0,
		y: 0,
		width: 0,
		height: 0,
		sourceCrop: { x: 0, y: 0, width: 1, height: 1 },
	};
	private settings: SceneSettings;
	private readonly options: SceneCompositorOptions;
	private readonly springs = new SceneCameraSprings();
	private motionBlurState: MotionBlurState = createMotionBlurState();
	/** Reused as the spring camera's transform override (no per-frame allocation). */
	private readonly appliedPose: SceneCameraPose = { scale: 1, x: 0, y: 0 };
	private sprite: Sprite | null = null;
	private maskGraphics: Graphics | null = null;
	private borderGraphics: Graphics | null = null;
	private deviceFrameChrome: DeviceFrameChrome | null = null;
	private laidOut = false;
	/** Which filters are attached (see syncVideoFilters); -1 forces the next sync. */
	private attachedFiltersKey = 0;

	constructor(settings: SceneSettings, options: SceneCompositorOptions) {
		this.settings = settings;
		this.options = options;
		if (options.zoomMotionBlur) {
			const blurFilters = createZoomMotionBlurFilters();
			this.zoomBlurFilter = blurFilters.zoomBlur;
			this.motionBlurFilter = blurFilters.motionBlur;
		}
		this.videoEffectsContainer.filters = null;
		this.cameraContainer.addChild(this.videoEffectsContainer);
		this.videoEffectsContainer.addChild(this.videoContainer);
		this.cameraContainer.addChild(this.cursorContainer);
	}

	/** The recording's sprite, from `attachVideo` until `detachVideo`. */
	get videoSprite(): Sprite | null {
		return this.sprite;
	}

	/** Whether a layout has been applied since the video was attached. */
	get isLaidOut(): boolean {
		return this.laidOut;
	}

	updateSettings(settings: SceneSettings): void {
		this.settings = settings;
	}

	/**
	 * Puts the recording in the scene with its mask, frame border and device frame chrome.
	 * The texture stays the caller's.
	 */
	attachVideo(texture: Texture): Sprite {
		this.detachVideo();
		const sprite = new Sprite(texture);
		this.videoContainer.addChildAt(sprite, 0);
		const maskGraphics = new Graphics();
		this.cameraContainer.addChild(maskGraphics);
		this.videoEffectsContainer.mask = maskGraphics;
		// The frame border sits outside the mask and zooms with the camera, under the cursor;
		// the window or device frame chrome sits under the border.
		const borderGraphics = new Graphics();
		borderGraphics.visible = false;
		this.cameraContainer.addChildAt(
			borderGraphics,
			this.cameraContainer.getChildIndex(this.videoEffectsContainer),
		);
		const deviceFrameChrome = new DeviceFrameChrome(this.options.onDeviceFrameRasterized);
		this.cameraContainer.addChildAt(
			deviceFrameChrome.sprite,
			this.cameraContainer.getChildIndex(borderGraphics),
		);
		this.sprite = sprite;
		this.maskGraphics = maskGraphics;
		this.borderGraphics = borderGraphics;
		this.deviceFrameChrome = deviceFrameChrome;
		return sprite;
	}

	/** Removes what `attachVideo` added (safe after the scene is destroyed). */
	detachVideo(): void {
		if (!this.sprite) return;
		this.videoEffectsContainer.mask = null;
		destroyPixiContainer(this.sprite);
		destroyPixiContainer(this.maskGraphics);
		destroyPixiContainer(this.borderGraphics);
		this.deviceFrameChrome?.destroy();
		this.sprite = null;
		this.maskGraphics = null;
		this.borderGraphics = null;
		this.deviceFrameChrome = null;
		this.laidOut = false;
	}

	/**
	 * Fits the recording into a `viewportWidth` × `viewportHeight` stage with the frame and crop
	 * settings, and draws its mask, frame border and device frame chrome. With
	 * `holdUntilChromeReady`, a layout whose chrome is not rasterized yet is not applied: the
	 * chrome is prepared, `onDeviceFrameRasterized` fires when it lands, and this returns null.
	 */
	layout(
		viewportWidth: number,
		viewportHeight: number,
		videoWidth: number,
		videoHeight: number,
		holdUntilChromeReady = false,
	): SceneLayout | null {
		const sprite = this.sprite;
		const maskGraphics = this.maskGraphics;
		if (!sprite || !maskGraphics) return null;

		const { frame, crop } = this.settings;
		const layout = computePaddedLayout({
			width: viewportWidth,
			height: viewportHeight,
			padding: frame.padding,
			frameInsets: getSceneFrameInsets(frame.deviceFrame, videoWidth, videoHeight, crop),
			cropRegion: crop,
			videoWidth,
			videoHeight,
		});

		if (holdUntilChromeReady && this.deviceFrameChrome) {
			const shapes = getSceneFrameShapes(layout, frame.borderRadius, frame.deviceFrame);
			if (!this.deviceFrameChrome.canShow(frame.deviceFrame, shapes)) {
				void this.deviceFrameChrome.prepare(frame.deviceFrame, shapes);
				return null;
			}
		}

		sprite.scale.set(layout.scale);
		sprite.position.set(layout.spriteX, layout.spriteY);
		const { shapes, chromeReady } = applySceneFrame({
			layout,
			borderRadius: frame.borderRadius,
			viewportWidth,
			maskGraphics,
			borderGraphics: this.borderGraphics,
			frameBorder: frame.border,
			deviceFrame: frame.deviceFrame,
			deviceFrameChrome: this.deviceFrameChrome,
		});

		this.stageSize = { width: viewportWidth, height: viewportHeight };
		this.maskRect = {
			x: layout.centerOffsetX,
			y: layout.centerOffsetY,
			width: layout.croppedDisplayWidth,
			height: layout.croppedDisplayHeight,
			sourceCrop: crop,
		};
		this.laidOut = true;
		return { layout, shapes, chromeReady };
	}

	/** The region the video layer's filters render (the whole stage). */
	setFilterArea(width: number, height: number): void {
		this.videoEffectsContainer.filterArea = new Rectangle(0, 0, width, height);
	}

	setBlurFilterResolution(resolution: number): void {
		if (this.motionBlurFilter) this.motionBlurFilter.resolution = resolution;
		if (this.zoomBlurFilter) this.zoomBlurFilter.resolution = resolution;
	}

	/**
	 * Attaches the video layer's filters in chain order: zoom motion blur, the annotation mask
	 * passes, then the colour grade (null for off). Each blur filter is attached only while it
	 * has a nonzero strength: an idle one still costs a full-stage pass and changes nothing.
	 * Call it after the camera moved; it touches the container only when the set changes.
	 */
	syncVideoFilters(maskFilters: readonly Filter[], colorGrade: Filter | null): void {
		const enabled = this.settings.zoomMotionBlur.amount > 0;
		const motionBlurFilter = this.motionBlurFilter;
		const zoomBlurFilter = this.zoomBlurFilter;
		const velocity = motionBlurFilter?.velocity;
		const motionActive =
			enabled &&
			velocity !== undefined &&
			(Math.abs(velocity.x) > BLUR_FILTER_EPSILON ||
				Math.abs(velocity.y) > BLUR_FILTER_EPSILON);
		const zoomActive =
			enabled &&
			zoomBlurFilter !== null &&
			Math.abs(zoomBlurFilter.strength) > BLUR_FILTER_EPSILON;
		const key =
			(motionActive ? 1 : 0) |
			(zoomActive ? 2 : 0) |
			(colorGrade ? 4 : 0) |
			(maskFilters.length << 3);
		if (key === this.attachedFiltersKey) return;

		this.attachedFiltersKey = key;
		this.videoEffectsContainer.filters = buildVideoEffectsFilters(
			motionActive ? motionBlurFilter : null,
			zoomActive ? zoomBlurFilter : null,
			maskFilters,
			colorGrade,
		);
	}

	/** Puts the camera back at rest (the springs keep their state). */
	resetCamera(): void {
		this.camera = createSceneCameraState();
	}

	/** Zeroes the zoom blur and forgets the previous camera pose it measures motion from. */
	resetZoomMotionBlur(): void {
		if (this.motionBlurFilter) {
			this.motionBlurFilter.velocity = { x: 0, y: 0 };
			this.motionBlurFilter.kernelSize = 5;
			this.motionBlurFilter.offset = 0;
		}
		if (this.zoomBlurFilter) {
			this.zoomBlurFilter.strength = 0;
			this.zoomBlurFilter.cardSize = null;
		}
		this.motionBlurState = createMotionBlurState();
		this.attachedFiltersKey = -1;
	}

	/** The pose that frames `target` exactly on the current layout (no springs). */
	getTargetPose(target: SceneZoomTarget): SceneCameraPose {
		return computeZoomTransform({
			stageSize: this.stageSize,
			baseMask: this.maskRect,
			zoomScale: target.scale,
			zoomProgress: target.progress,
			focusX: target.focus.cx,
			focusY: target.focus.cy,
		});
	}

	/**
	 * Spring engine: records `target` and moves the camera springs toward it for a frame
	 * `deltaMs` after the last one ("hold" keeps the pose). `applySpringCamera` shows the result.
	 */
	stepSpringCamera(target: SceneZoomTarget, motion: SceneCameraMotion, deltaMs: number): void {
		const pose = projectSceneCameraTarget(this.camera, target, this.stageSize, this.maskRect);
		this.springs.step(this.camera, pose, motion, deltaMs, this.settings.camera);
	}

	/**
	 * Spring engine: applies the camera pose to the camera container and sets the zoom blur for
	 * the step from the previous frame (or from `motionSample`; null clears the blur).
	 * Returns the transform applied.
	 */
	applySpringCamera(
		isPlaying: boolean,
		frameTimeMs: number,
		motionSample?: SceneCameraMotionSample | null,
	): SceneCameraPose {
		const camera = this.camera;
		const pose = this.appliedPose;
		pose.scale = camera.appliedScale;
		pose.x = camera.x;
		pose.y = camera.y;
		const { amount, tuning } = this.settings.zoomMotionBlur;
		return applyZoomTransform({
			cameraContainer: this.cameraContainer,
			zoomBlurFilter: this.zoomBlurFilter,
			motionBlurFilter: this.motionBlurFilter,
			stageSize: this.stageSize,
			baseMask: this.maskRect,
			zoomScale: camera.scale,
			zoomProgress: camera.progress,
			focusX: camera.focusX,
			focusY: camera.focusY,
			isPlaying,
			motionBlurAmount: amount,
			motionBlurTuning: tuning,
			transformOverride: pose,
			motionBlurState: this.motionBlurState,
			frameTimeMs,
			motionSample,
		});
	}

	/**
	 * Timeline engine: the camera and its blur are a pure function of timeline time. Applies
	 * them and records the pose in `camera`.
	 */
	applyTimelineCamera(timeline: ZoomTimeline, timeMs: number): ZoomTimelineFrame {
		const frame = applyZoomTimelineFrame({
			timeline,
			timeMs,
			cameraContainer: this.cameraContainer,
			motionBlurFilter: this.motionBlurFilter,
			zoomBlurFilter: this.zoomBlurFilter,
			stageSize: this.stageSize,
			baseMask: this.maskRect,
			motionBlurAmount: this.settings.zoomMotionBlur.amount,
		});
		writeZoomTimelineCameraState(this.camera, frame);
		return frame;
	}

	/**
	 * Releases the filters and the video layer. The containers go with the stage they were
	 * added to (destroy the Pixi application after this).
	 */
	destroy(): void {
		this.detachVideo();
		this.videoEffectsContainer.filters = null;
		this.zoomBlurFilter?.destroy();
		this.motionBlurFilter?.destroy();
	}
}
