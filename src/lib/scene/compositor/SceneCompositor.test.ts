import { type Container, Texture } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import {
	createSceneCameraState,
	projectSceneCameraTarget,
	SceneCameraSprings,
} from "@/lib/scene/camera/sceneCamera";
import type { SceneZoomTarget } from "@/lib/scene/camera/sceneMotion";
import { ZoomTimeline } from "@/lib/scene/camera/zoomTimeline";
import {
	applyZoomTimelineFrame,
	writeZoomTimelineCameraState,
} from "@/lib/scene/camera/zoomTimelineMotion";
import { applyZoomTransform, createMotionBlurState } from "@/lib/scene/camera/zoomTransform";
import { DEFAULT_DEVICE_FRAME, type DeviceFrameSettings } from "@/lib/scene/frame/deviceFrame";
import { computePaddedLayout } from "@/lib/scene/frame/layoutUtils";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import {
	DEFAULT_SCENE_SETTINGS,
	getZoomTimelineSettings,
	type SceneSettings,
} from "@/lib/scene/sceneSettings";
import { SceneCompositor, type SceneCompositorOptions } from "./SceneCompositor";

const { rasterize } = vi.hoisted(() => ({
	rasterize: vi.fn(
		async (_svg: string, width: number, height: number) =>
			({ width, height }) as HTMLCanvasElement,
	),
}));

// Pixi's filters need a GPU context to build their programs; these stand in for them.
vi.mock("./videoEffects", async (importOriginal) => ({
	...(await importOriginal<typeof import("./videoEffects")>()),
	createZoomMotionBlurFilters: () => ({
		motionBlur: createBlurFilterStub("motion"),
		zoomBlur: createBlurFilterStub("zoom"),
	}),
}));

// The device frame chrome rasterizes with the DOM; tests hand it canvases on demand.
vi.mock("@/lib/scene/frame/deviceFrameLayer", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/scene/frame/deviceFrameLayer")>();
	class TestDeviceFrameChrome extends actual.DeviceFrameChrome {
		constructor(onRasterized?: () => void) {
			super(onRasterized, { rasterize, createTexture: () => new Texture() });
		}
	}
	return { ...actual, DeviceFrameChrome: TestDeviceFrameChrome };
});

function createBlurFilterStub(name: string) {
	return {
		name,
		velocity: { x: 0, y: 0 },
		kernelSize: 5,
		offset: 0,
		strength: 0,
		cardSize: null as { width: number; height: number } | null,
		center: { x: 0, y: 0 },
		resolution: 1,
		destroy: vi.fn(),
	};
}

function sceneSettings(patch: (settings: SceneSettings) => void = () => undefined) {
	const settings = structuredClone(DEFAULT_SCENE_SETTINGS);
	settings.frame.padding = 20;
	settings.zoomMotionBlur.amount = 1;
	patch(settings);
	return settings;
}

const OPTIONS: SceneCompositorOptions = { zoomMotionBlur: true };

function laidOutCompositor(options: SceneCompositorOptions, settings = sceneSettings()) {
	const compositor = new SceneCompositor(settings, options);
	compositor.attachVideo(new Texture());
	compositor.layout(1920, 1080, 2560, 1440);
	return compositor;
}

const childIndex = (parent: Container, child: unknown) =>
	parent.children.indexOf(child as Container);

describe("SceneCompositor scene graph", () => {
	it("masks the whole filtered video layer, so the zoom blur stays inside the corners", () => {
		const compositor = new SceneCompositor(sceneSettings(), OPTIONS);
		const sprite = compositor.attachVideo(new Texture());
		const { cameraContainer, videoEffectsContainer, videoContainer, cursorContainer } =
			compositor;

		expect(cameraContainer.children).toHaveLength(5);
		const mask = cameraContainer.children[4];
		expect(videoEffectsContainer.mask).toBe(mask);
		expect(videoContainer.mask).toBeFalsy();
		expect(videoEffectsContainer.children).toEqual([videoContainer]);
		expect(videoContainer.children).toEqual([sprite]);
		// Chrome and border under the video layer, the cursor above it.
		expect(childIndex(cameraContainer, videoEffectsContainer)).toBe(2);
		expect(childIndex(cameraContainer, cursorContainer)).toBe(3);
		expect(cameraContainer.children[1].visible).toBe(false);
	});

	it("keeps layers the driver added under the camera in place around the video", () => {
		const compositor = new SceneCompositor(sceneSettings(), OPTIONS);
		const shadow = new (compositor.cameraContainer.constructor as typeof Container)();
		compositor.cameraContainer.addChildAt(shadow, 0);
		compositor.attachVideo(new Texture());
		expect(childIndex(compositor.cameraContainer, shadow)).toBe(0);
		expect(childIndex(compositor.cameraContainer, compositor.videoEffectsContainer)).toBe(3);
	});

	it("removes the recording, mask, border and chrome when the video detaches", () => {
		const compositor = laidOutCompositor(OPTIONS);
		const sprite = compositor.videoSprite;
		compositor.detachVideo();

		expect(sprite?.destroyed).toBe(true);
		expect(compositor.videoSprite).toBeNull();
		expect(compositor.isLaidOut).toBe(false);
		expect(compositor.videoEffectsContainer.mask).toBeFalsy();
		expect(compositor.cameraContainer.children).toEqual([
			compositor.videoEffectsContainer,
			compositor.cursorContainer,
		]);
		expect(compositor.layout(1920, 1080, 2560, 1440)).toBeNull();
	});

	it("creates no blur filters when the export's blur is off", () => {
		const compositor = new SceneCompositor(sceneSettings(), {
			...OPTIONS,
			zoomMotionBlur: false,
		});
		expect(compositor.motionBlurFilter).toBeNull();
		expect(compositor.zoomBlurFilter).toBeNull();
		compositor.syncVideoFilters([], null);
		expect(compositor.videoEffectsContainer.filters).toBeNull();
	});
});

describe("SceneCompositor layout", () => {
	it("fits the recording with the frame and crop settings", () => {
		const settings = sceneSettings((s) => {
			s.crop = { x: 0.1, y: 0, width: 0.8, height: 1 };
		});
		const compositor = laidOutCompositor(OPTIONS, settings);
		const expected = computePaddedLayout({
			width: 1920,
			height: 1080,
			padding: 20,
			frameInsets: null,
			cropRegion: settings.crop,
			videoWidth: 2560,
			videoHeight: 1440,
		});

		expect(compositor.isLaidOut).toBe(true);
		expect(compositor.stageSize).toEqual({ width: 1920, height: 1080 });
		expect(compositor.maskRect).toEqual({
			x: expected.centerOffsetX,
			y: expected.centerOffsetY,
			width: expected.croppedDisplayWidth,
			height: expected.croppedDisplayHeight,
			sourceCrop: settings.crop,
		});
		expect(compositor.videoSprite?.scale.x).toBe(expected.scale);
		expect(compositor.videoSprite?.position.x).toBe(expected.spriteX);
		expect(compositor.videoSprite?.position.y).toBe(expected.spriteY);
	});

	it("keeps the previous layout until the chrome for a new frame style is ready", async () => {
		const browser: DeviceFrameSettings = { ...DEFAULT_DEVICE_FRAME, style: "browser" };
		let landRaster: (() => void) | null = null;
		rasterize.mockImplementationOnce(
			(_svg: string, width: number, height: number) =>
				new Promise<HTMLCanvasElement>((resolve) => {
					landRaster = () => resolve({ width, height } as HTMLCanvasElement);
				}),
		);
		const settings = sceneSettings();
		const relayout = vi.fn(() => compositor.layout(1920, 1080, 2560, 1440, true));
		const compositor = new SceneCompositor(settings, {
			...OPTIONS,
			onDeviceFrameRasterized: relayout,
		});
		compositor.attachVideo(new Texture());
		expect(compositor.layout(1920, 1080, 2560, 1440, true)).not.toBeNull();
		const maskRect = compositor.maskRect;
		const spriteScale = compositor.videoSprite?.scale.x;

		compositor.updateSettings({
			...settings,
			frame: { ...settings.frame, deviceFrame: browser },
		});
		expect(compositor.layout(1920, 1080, 2560, 1440, true)).toBeNull();
		// Nothing moved: the frame switch waits for its chrome.
		expect(compositor.maskRect).toBe(maskRect);
		expect(compositor.videoSprite?.scale.x).toBe(spriteScale);

		(landRaster as (() => void) | null)?.();
		await vi.waitFor(() => expect(relayout).toHaveBeenCalledTimes(1));
		// The raster re-ran the layout, which now applied the frame and its chrome together.
		expect(relayout.mock.results[0].value).not.toBeNull();
		expect(compositor.maskRect).not.toBe(maskRect);
		expect(compositor.videoSprite?.scale.x).toBeLessThan(spriteScale ?? 0);
	});
});

describe("SceneCompositor camera", () => {
	const targets: SceneZoomTarget[] = [
		{ scale: 1, focus: { cx: 0.5, cy: 0.5 }, progress: 0 },
		{ scale: 2, focus: { cx: 0.3, cy: 0.4 }, progress: 0.4 },
		{ scale: 2, focus: { cx: 0.3, cy: 0.4 }, progress: 1 },
		{ scale: 2.5, focus: { cx: 0.7, cy: 0.6 }, progress: 1 },
		{ scale: 1, focus: { cx: 0.5, cy: 0.5 }, progress: 0 },
	];

	it("springs toward each target and applies the pose and blur as the shared camera does", () => {
		const compositor = laidOutCompositor(OPTIONS);
		const settings = sceneSettings();
		const state = createSceneCameraState();
		const springs = new SceneCameraSprings();
		const motionBlurState = createMotionBlurState();
		const reference = {
			container: { scale: { set: vi.fn() }, position: { set: vi.fn() } },
			motionBlur: createBlurFilterStub("motion"),
			zoomBlur: createBlurFilterStub("zoom"),
		};

		for (let frame = 0; frame < 120; frame++) {
			const target = targets[Math.floor(frame / 24)];
			const timeMs = frame * (1000 / 30);
			compositor.stepSpringCamera(target, "spring", 1000 / 30);
			const applied = compositor.applySpringCamera(true, timeMs);

			const pose = projectSceneCameraTarget(
				state,
				target,
				compositor.stageSize,
				compositor.maskRect,
			);
			springs.step(state, pose, "spring", 1000 / 30, settings.camera);
			applyZoomTransform({
				cameraContainer: reference.container as unknown as Container,
				zoomBlurFilter: reference.zoomBlur as never,
				motionBlurFilter: reference.motionBlur as never,
				stageSize: compositor.stageSize,
				baseMask: compositor.maskRect,
				zoomScale: state.scale,
				zoomProgress: state.progress,
				focusX: state.focusX,
				focusY: state.focusY,
				isPlaying: true,
				motionBlurAmount: settings.zoomMotionBlur.amount,
				motionBlurTuning: settings.zoomMotionBlur.tuning,
				transformOverride: { scale: state.appliedScale, x: state.x, y: state.y },
				motionBlurState,
				frameTimeMs: timeMs,
			});

			expect(compositor.camera).toEqual(state);
			expect(applied).toEqual({ scale: state.appliedScale, x: state.x, y: state.y });
			expect(compositor.cameraContainer.scale.x).toBe(state.appliedScale);
			expect(compositor.cameraContainer.position.x).toBe(state.x);
			expect(compositor.cameraContainer.position.y).toBe(state.y);
			const { destroy: _a, ...motionBlur } =
				compositor.motionBlurFilter as never as ReturnType<typeof createBlurFilterStub>;
			const { destroy: _b, ...referenceMotionBlur } = reference.motionBlur;
			expect(motionBlur).toEqual(referenceMotionBlur);
			expect((compositor.zoomBlurFilter as never as { strength: number }).strength).toBe(
				reference.zoomBlur.strength,
			);
		}
		// The camera actually zoomed and the blur ran.
		expect(compositor.camera.appliedScale).toBeLessThan(2);
		expect(reference.zoomBlur.strength).not.toBe(0);
	});

	it("jumps to the target on snap and holds the pose on hold", () => {
		const compositor = laidOutCompositor(OPTIONS);
		compositor.stepSpringCamera(targets[3], "snap", 16);
		const snapped = compositor.getTargetPose(targets[3]);
		expect(compositor.camera).toMatchObject({
			appliedScale: snapped.scale,
			x: snapped.x,
			y: snapped.y,
		});
		compositor.stepSpringCamera(targets[0], "hold", 16);
		expect(compositor.camera).toMatchObject({ appliedScale: snapped.scale, x: snapped.x });
		expect(compositor.camera.scale).toBe(1);

		compositor.resetCamera();
		expect(compositor.camera).toEqual(createSceneCameraState());
	});

	it("samples the timeline camera as a pure function of time", () => {
		const zoomRegions: ZoomRegion[] = [
			{ id: "z", startMs: 500, endMs: 2500, depth: 3, focus: { cx: 0.3, cy: 0.6 } },
		];
		const settings = sceneSettings((s) => {
			s.camera.engine = "timeline";
		});
		const timeline = new ZoomTimeline(
			getZoomTimelineSettings(settings, {
				zoomRegions,
				cursorTelemetry: [],
				clipRegions: [],
			}),
		);
		const compositor = laidOutCompositor(OPTIONS, settings);
		const reference = {
			container: { scale: { set: vi.fn() }, position: { set: vi.fn() } },
			motionBlur: createBlurFilterStub("motion"),
			zoomBlur: createBlurFilterStub("zoom"),
		};
		const state = createSceneCameraState();

		for (const timeMs of [0, 400, 700, 1200, 2600, 2900]) {
			const frame = compositor.applyTimelineCamera(timeline, timeMs);
			const expected = applyZoomTimelineFrame({
				timeline,
				timeMs,
				cameraContainer: reference.container as unknown as Container,
				motionBlurFilter: reference.motionBlur as never,
				zoomBlurFilter: reference.zoomBlur as never,
				stageSize: compositor.stageSize,
				baseMask: compositor.maskRect,
				motionBlurAmount: settings.zoomMotionBlur.amount,
			});
			writeZoomTimelineCameraState(state, expected);
			expect(frame).toEqual(expected);
			expect(compositor.camera).toEqual(state);
			expect(compositor.cameraContainer.scale.x).toBe(expected.scale);
			expect(compositor.cameraContainer.position.x).toBe(expected.x);
			expect((compositor.zoomBlurFilter as never as { strength: number }).strength).toBe(
				reference.zoomBlur.strength,
			);
		}
		expect(compositor.camera.appliedScale).toBeGreaterThan(1);
	});
});

describe("SceneCompositor video filters", () => {
	const mask = { name: "mask" } as never;
	const grade = { name: "grade" } as never;

	it("attaches the blur filters only while they blur", () => {
		const compositor = laidOutCompositor(OPTIONS);
		compositor.syncVideoFilters([], null);
		expect(compositor.videoEffectsContainer.filters).toBeNull();

		(compositor.zoomBlurFilter as never as { strength: number }).strength = 0.2;
		compositor.syncVideoFilters([mask], grade);
		const filters = compositor.videoEffectsContainer.filters;
		expect(filters).toEqual([compositor.zoomBlurFilter, mask, grade]);
		// Unchanged: the chain is not rebuilt.
		compositor.syncVideoFilters([mask], grade);
		expect(compositor.videoEffectsContainer.filters).toBe(filters);

		compositor.resetZoomMotionBlur();
		expect((compositor.zoomBlurFilter as never as { strength: number }).strength).toBe(0);
		compositor.syncVideoFilters([mask], grade);
		expect(compositor.videoEffectsContainer.filters).toEqual([mask, grade]);
	});

	it("detaches the blur filters when the blur is turned off", () => {
		const settings = sceneSettings();
		const compositor = laidOutCompositor(OPTIONS, settings);
		(compositor.motionBlurFilter as never as { velocity: { x: number } }).velocity.x = 3;
		compositor.syncVideoFilters([], null);
		expect(compositor.videoEffectsContainer.filters).toEqual([compositor.motionBlurFilter]);

		compositor.updateSettings({
			...settings,
			zoomMotionBlur: { ...settings.zoomMotionBlur, amount: 0 },
		});
		compositor.syncVideoFilters([], null);
		expect(compositor.videoEffectsContainer.filters).toBeNull();
	});

	it("destroys its blur filters", () => {
		const compositor = laidOutCompositor(OPTIONS);
		const motionBlur = compositor.motionBlurFilter as never as { destroy: () => void };
		compositor.destroy();
		expect(motionBlur.destroy).toHaveBeenCalledTimes(1);
		expect(compositor.videoSprite).toBeNull();
		expect(compositor.videoEffectsContainer.filters).toBeNull();
	});
});
