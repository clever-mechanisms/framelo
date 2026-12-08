import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SCENE_SETTINGS, type SceneSettings } from "@/lib/scene/sceneSettings";
import { DEFAULT_WEBCAM_OVERLAY } from "../scene/model/webcam";

/** Scene settings for one renderer: a fresh copy, so tests can change it in place. */
function sceneSettings(wallpaper: string): SceneSettings {
	const settings = structuredClone(DEFAULT_SCENE_SETTINGS);
	settings.frame.wallpaper = wallpaper;
	settings.frame.shadowIntensity = 0;
	settings.frame.backgroundBlur = 0;
	settings.webcam = { ...DEFAULT_WEBCAM_OVERLAY, enabled: false };
	// These tests drive the legacy camera, which projects without a zoom engine use.
	settings.camera.engine = "legacy";
	return settings;
}

const {
	cancelForwardFrameSourceMock,
	destroyForwardFrameSourceMock,
	getForwardFrameAtTimeMock,
	initializeForwardFrameSourceMock,
	pixiApplicationInstancesMock,
	pixiInitializationErrorsMock,
	resolveMediaElementSourceMock,
} = vi.hoisted(() => ({
	cancelForwardFrameSourceMock: vi.fn(),
	destroyForwardFrameSourceMock: vi.fn(async () => undefined),
	getForwardFrameAtTimeMock: vi.fn(async () => null),
	initializeForwardFrameSourceMock: vi.fn(async () => undefined),
	pixiApplicationInstancesMock: [] as Array<{
		destroy: ReturnType<typeof vi.fn>;
		init: ReturnType<typeof vi.fn>;
		renderer: { destroy: ReturnType<typeof vi.fn> };
		stage: { destroy: ReturnType<typeof vi.fn> };
	}>,
	pixiInitializationErrorsMock: [] as Array<Error | undefined>,
	resolveMediaElementSourceMock: vi.fn(async () => ({
		src: "blob:background",
		revoke: vi.fn(),
	})),
}));

vi.mock("pixi.js", () => ({
	Application: class {
		destroy = vi.fn(() => {
			throw new TypeError("this._cancelResize is not a function");
		});
		init = vi.fn(async () => {
			const error = pixiInitializationErrorsMock.shift();
			if (error) throw error;
		});
		renderer = { destroy: vi.fn() };
		stage = { destroy: vi.fn() };

		constructor() {
			pixiApplicationInstancesMock.push(this);
		}
	},
	BlurFilter: class {},
	Container: class {
		visible = true;
		addChild = vi.fn();
		addChildAt = vi.fn();
		removeChildren = vi.fn();
	},
	Graphics: class {},
	Sprite: class {
		visible = true;
		x = 0;
		y = 0;
		alpha = 1;
		scale = { x: 1, y: 1, set: vi.fn() };
		anchor = { x: 0.5, y: 0.5, set: vi.fn() };
		position = { set: vi.fn() };
		texture: { destroy: ReturnType<typeof vi.fn> };

		constructor(texture = { destroy: vi.fn() }) {
			this.texture = texture;
		}
	},
	Texture: {
		from: vi.fn(() => ({ source: { update: vi.fn() }, destroy: vi.fn() })),
	},
}));

vi.mock("pixi-filters/motion-blur", () => ({
	MotionBlurFilter: class {},
}));

vi.mock("@/lib/scene/frame/zoomBlurFilter", () => ({
	ZoomBlurFilter: class {},
}));

vi.mock("@/lib/assetPath", () => ({
	getAssetPath: vi.fn(async (value: string) => value),
	getExportableVideoUrl: vi.fn(async (value: string) => value),
	getRenderableAssetUrl: vi.fn((value: string) => value),
}));

vi.mock("@/lib/scene/camera/zoomRegionUtils", () => ({
	findDominantRegion: vi.fn(() => ({
		region: null,
		strength: 0,
		blendedScale: 1,
		transition: null,
	})),
}));

vi.mock("@/lib/scene/camera/zoomTransform", () => ({
	applyZoomTransform: vi.fn(),
	computeFocusFromTransform: vi.fn(() => ({ cx: 0.5, cy: 0.5 })),
	computeZoomTransform: vi.fn(() => ({ scale: 1, x: 0, y: 0 })),
	createMotionBlurState: vi.fn(() => ({})),
}));

vi.mock("@/lib/scene/cursor/cursorRenderer", () => ({
	PixiCursorOverlay: class {
		container = {};
		update = vi.fn();
		destroy = vi.fn();
	},
}));

vi.mock("@/lib/scene/cursor/cursorRenderConfig", () => ({
	DEFAULT_CURSOR_CONFIG: {
		dotRadius: 28,
		smoothingFactor: 0.18,
		motionBlur: 0,
		clickBounce: 1,
		sway: 0,
	},
}));

vi.mock("@/lib/scene/cursor/cursorAssets", () => ({
	preloadCursorAssets: vi.fn(async () => undefined),
}));

vi.mock("./forwardFrameSource", () => ({
	ForwardFrameSource: class {
		cancel = cancelForwardFrameSourceMock;
		destroy = destroyForwardFrameSourceMock;
		getFrameAtTime = getForwardFrameAtTimeMock;
		initialize = initializeForwardFrameSourceMock;
	},
}));

vi.mock("./localMediaSource", () => ({
	resolveMediaElementSource: resolveMediaElementSourceMock,
}));

vi.mock("./annotationRenderer", () => ({
	preloadAnnotationAssets: vi.fn(async () => ({ imageCache: new Map() })),
	renderAnnotationToCanvas: vi.fn(async () => null),
	renderAnnotations: vi.fn(async () => undefined),
}));

import { testRenderTimeline } from "@/lib/scene/testing/renderTimeline";
import { FrameRenderer } from "./frameRenderer";
import { ExportFrameOutput } from "./frameRenderer/exportFrameOutput";

function createMockContext() {
	return {
		clearRect: vi.fn(),
		drawImage: vi.fn(),
		fillRect: vi.fn(),
		save: vi.fn(),
		restore: vi.fn(),
		getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(0) })),
		globalAlpha: 1,
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "high",
	} as unknown as CanvasRenderingContext2D;
}

function createMockCanvas() {
	const context = createMockContext();
	return {
		width: 0,
		height: 0,
		getContext: vi.fn(() => context),
		context,
	};
}

function createRenderer() {
	return new FrameRenderer({
		width: 1920,
		height: 1080,
		nativeReadbackMode: "pixels",
		settings: sceneSettings("#000000"),
		videoWidth: 1920,
		videoHeight: 1080,
		timeline: testRenderTimeline({
			clipRegions: [],
			annotationRegions: [
				{
					id: "blur-1",
					startMs: 0,
					endMs: 1000,
					type: "blur",
					content: "",
					position: { x: 10, y: 10 },
					size: { width: 20, height: 20 },
					style: {
						color: "#ffffff",
						backgroundColor: "transparent",
						fontSize: 24,
						fontFamily: "Inter",
						fontWeight: "normal",
						fontStyle: "normal",
						textDecoration: "none",
						textAlign: "center",
						borderRadius: 0,
					},
					zIndex: 1,
					blurIntensity: 20,
				},
			],
		}),
	});
}

it("bypasses blur annotation compositing during gaps and clears stale composite frames", async () => {
	const renderer = createRenderer();
	const camera = { visible: true };
	const canvas = createMockCanvas();
	const render = vi.fn();
	const webcam = { hide: vi.fn() };
	const captions = { visible: true };
	const output = new ExportFrameOutput([], 1920, 1080);
	vi.spyOn(output, "hasActiveBlurAnnotations").mockReturnValue(true);
	const compose = vi.spyOn(output, "composeBlurAnnotations");
	// A blur composite from the previous frame.
	Object.assign(output, { outputCanvasOverride: createMockCanvas() });
	Object.assign(renderer, {
		output,
		scene: {
			app: { canvas, render },
			compositor: { cameraContainer: camera },
			background: { hasVideoSource: () => false },
			webcamOverlay: webcam,
			captions: { container: captions },
			keystrokes: null,
		},
	});
	await renderer.renderFrame(null, 0, 0, 33333, 1500000);
	expect(camera.visible).toBe(false);
	expect(webcam.hide).toHaveBeenCalledOnce();
	expect(captions.visible).toBe(false);
	expect(compose).not.toHaveBeenCalled();
	expect(render).toHaveBeenCalledOnce();
	expect(renderer.getCanvas()).toBe(canvas);
});

describe("FrameRenderer Pixi lifecycle", () => {
	it("continues to the next backend when failed-init cleanup would throw", async () => {
		pixiApplicationInstancesMock.length = 0;
		pixiInitializationErrorsMock.length = 0;
		pixiInitializationErrorsMock.push(new Error("WebGPU initialization failed"), undefined);
		vi.stubGlobal("navigator", { gpu: {} });

		try {
			const renderer = createRenderer() as unknown as {
				config: { preferredRenderBackend?: "webgl" | "webgpu" };
				createPixiApplication: (
					canvas: HTMLCanvasElement,
				) => Promise<{ backend: "webgl" | "webgpu" }>;
			};
			renderer.config.preferredRenderBackend = "webgpu";

			await expect(
				renderer.createPixiApplication({} as HTMLCanvasElement),
			).resolves.toMatchObject({
				backend: "webgl",
			});

			expect(pixiApplicationInstancesMock).toHaveLength(2);
			expect(pixiApplicationInstancesMock[0].destroy).not.toHaveBeenCalled();
			expect(pixiApplicationInstancesMock[0].stage.destroy).toHaveBeenCalledTimes(1);
			expect(pixiApplicationInstancesMock[0].renderer.destroy).toHaveBeenCalledTimes(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("defaults to WebGL when no backend is preferred, even when WebGPU is available", async () => {
		pixiApplicationInstancesMock.length = 0;
		pixiInitializationErrorsMock.length = 0;
		// Chromium exposes navigator.gpu, but Pixi's WebGPU bind-group path can crash
		// with "Cannot read properties of undefined (reading '_resourceType')".
		vi.stubGlobal("navigator", { gpu: {} });

		try {
			const renderer = createRenderer() as unknown as {
				config: { preferredRenderBackend?: "webgl" | "webgpu" };
				createPixiApplication: (
					canvas: HTMLCanvasElement,
				) => Promise<{ backend: "webgl" | "webgpu" }>;
			};
			renderer.config.preferredRenderBackend = undefined;

			await expect(
				renderer.createPixiApplication({} as HTMLCanvasElement),
			).resolves.toMatchObject({
				backend: "webgl",
			});

			expect(pixiInitializationErrorsMock).toHaveLength(0);
			expect(pixiApplicationInstancesMock).toHaveLength(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe("FrameRenderer frame sequencing", () => {
	it("resumes visual layers after a background gap", async () => {
		const renderer = createRenderer();
		const sceneCanvas = createMockCanvas();
		const render = vi.fn();
		const syncWebcam = vi.fn();
		const syncBackground = vi.fn();
		const updateAnnotations = vi.fn();
		const updateCaptions = vi.fn();
		const updateWebcam = vi.fn();
		const updateAnimation = vi.fn();
		const updateEffects = vi.fn();
		const camera = { visible: true };
		Object.assign(renderer, {
			config: {
				width: 1920,
				height: 1080,
				timelineEffects: true,
				settings: DEFAULT_SCENE_SETTINGS,
				timeline: testRenderTimeline({ clipRegions: [] }),
			},
			output: new ExportFrameOutput([], 1920, 1080),
			camera: { advance: updateAnimation, apply: vi.fn() },
			scene: {
				app: { canvas: sceneCanvas, render, screen: {} },
				stager: { detach: async (frame: VideoFrame) => frame },
				compositor: {
					cameraContainer: camera,
					isLaidOut: true,
					camera: { appliedScale: 1, x: 0, y: 0 },
					maskRect: { x: 0, y: 0, width: 1920, height: 1080 },
				},
				recording: { upload: vi.fn(), updateEffects },
				annotations: { isReady: true, update: updateAnnotations },
				captions: { container: { visible: true }, update: updateCaptions },
				webcamSource: { isActive: true, sync: syncWebcam },
				webcamOverlay: { update: updateWebcam, hide: vi.fn() },
				background: { hasVideoSource: () => true, syncVideoFrame: syncBackground },
				cursor: null,
				keystrokes: null,
			},
		});
		await renderer.renderFrame({} as VideoFrame, 0, 0, 33_333, 0);
		expect(renderer.getCanvas()).toBe(sceneCanvas);

		await renderer.renderFrame(null, 0, 0, 33_333, 1_500_000);
		expect(updateAnimation).toHaveBeenLastCalledWith(expect.anything(), 1500, 0);
		expect(renderer.getCanvas()).toBe(sceneCanvas);
		expect(render).toHaveBeenCalledTimes(2);
		expect(syncBackground).toHaveBeenCalledTimes(2);
		expect(camera.visible).toBe(false);
		for (const callback of [syncWebcam, updateAnnotations, updateCaptions, updateWebcam]) {
			expect(callback).toHaveBeenCalledTimes(1);
		}

		await renderer.renderFrame({} as VideoFrame, 6_000_000, 6_000_000, 33_333, 2_000_000);
		expect(renderer.getCanvas()).toBe(sceneCanvas);
		expect(camera.visible).toBe(true);
		expect(render).toHaveBeenCalledTimes(3);
		expect(syncWebcam).toHaveBeenLastCalledWith(6);
		expect(syncBackground).toHaveBeenLastCalledWith(2);
		expect(updateAnnotations).toHaveBeenLastCalledWith(2000, 1);
		expect(updateCaptions).toHaveBeenLastCalledWith(6000);
		// Every composed frame updates the recording's effects (re-syncing its video filters)
		// after the camera moved.
		expect(updateEffects).toHaveBeenCalledTimes(2);
	});

	it("does not burn captions into frames when captions are disabled with populated cues", async () => {
		const createdCanvases: ReturnType<typeof createMockCanvas>[] = [];
		vi.stubGlobal("document", {
			createElement: vi.fn(() => {
				const canvas = createMockCanvas();
				createdCanvases.push(canvas);
				return canvas;
			}),
		});
		try {
			const { CaptionOverlayLayer } = await import("./frameRenderer/captionOverlayLayer");
			const { DEFAULT_AUTO_CAPTION_SETTINGS } = await import("@/lib/scene/model/captions");
			const disabledSettings = { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: false };
			const cues = [{ id: "c1", startMs: 0, endMs: 5_000, text: "Hidden caption" }];
			const captions = new CaptionOverlayLayer(cues, disabledSettings, 1920, 1080);
			captions.setup();

			const renderer = createRenderer();
			const sceneCanvas = createMockCanvas();
			const render = vi.fn();
			Object.assign(renderer, {
				config: {
					width: 1920,
					height: 1080,
					timelineEffects: true,
					settings: DEFAULT_SCENE_SETTINGS,
					timeline: testRenderTimeline({
						clipRegions: [],
						autoCaptions: cues,
						autoCaptionSettings: disabledSettings,
					}),
				},
				output: new ExportFrameOutput([], 1920, 1080),
				camera: { advance: vi.fn(), apply: vi.fn() },
				scene: {
					app: { canvas: sceneCanvas, render, screen: {} },
					stager: { detach: async (frame: VideoFrame) => frame },
					compositor: {
						cameraContainer: { visible: true },
						isLaidOut: true,
						camera: { appliedScale: 1, x: 0, y: 0 },
						maskRect: { x: 0, y: 0, width: 1920, height: 1080 },
					},
					recording: { upload: vi.fn(), updateEffects: vi.fn() },
					annotations: { isReady: true, update: vi.fn() },
					captions,
					webcamSource: null,
					webcamOverlay: { update: vi.fn(), hide: vi.fn() },
					background: { hasVideoSource: () => false, syncVideoFrame: vi.fn() },
					cursor: null,
					keystrokes: null,
				},
			});

			await renderer.renderFrame({} as VideoFrame, 1_000_000, 1_000_000, 33_333, 1_000_000);

			expect(captions.container.visible).toBe(false);
			expect(createdCanvases).toHaveLength(0);
			expect(render).toHaveBeenCalledTimes(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
