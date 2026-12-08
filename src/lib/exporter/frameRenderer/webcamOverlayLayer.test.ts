import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WEBCAM_OVERLAY } from "@/lib/scene/model/webcam";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";

vi.mock("pixi.js", () => {
	class MockContainer {
		visible = true;
		mask: unknown = null;
		position = { set: vi.fn() };
		addChild = vi.fn();
		addChildAt = vi.fn();
	}
	class MockGraphics {
		clear = vi.fn();
		moveTo = vi.fn();
		lineTo = vi.fn();
		closePath = vi.fn();
		fill = vi.fn();
	}
	class MockSprite {
		scale = { set: vi.fn() };
		anchor = { set: vi.fn() };
		position = { set: vi.fn() };
		texture: unknown;
		constructor(texture: unknown) {
			this.texture = texture;
		}
	}
	return {
		Container: MockContainer,
		Graphics: MockGraphics,
		Sprite: MockSprite,
		Texture: { from: vi.fn(() => ({ source: { update: vi.fn() }, destroy: vi.fn() })) },
	};
});

import type { VideoFrameStager } from "./videoFrameStaging";
import { WebcamOverlayLayer } from "./webcamOverlayLayer";
import { ExportWebcamSource } from "./webcamSource";

type WebcamLayerInternals = WebcamOverlayLayer & {
	sprite: unknown;
	shadowLayers: unknown[];
	frameCacheCanvas: ReturnType<typeof createMockCanvas> | null;
	frameCacheCtx: ReturnType<typeof createMockCanvas>["context"];
	resolveRenderableWebcamSource: (
		liveSource: unknown,
		width: number,
		height: number,
		canUseLiveSource: boolean,
	) => { source: unknown; width: number; height: number; mode: string } | null;
};

function createMockCanvas() {
	const context = {
		clearRect: vi.fn(),
		drawImage: vi.fn(),
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "high",
	};
	return { width: 0, height: 0, getContext: vi.fn(() => context), context };
}

function createWebcamLayer(webcam: Partial<WebcamSettings> = {}) {
	const layer = new WebcamOverlayLayer(
		{ ...DEFAULT_WEBCAM_OVERLAY, enabled: true, ...webcam },
		1920,
		1080,
		{} as VideoFrameStager,
	) as WebcamLayerInternals;
	// Shadows rasterize on canvases of their own; these tests only follow the bubble.
	layer.shadowLayers.length = 0;
	return layer;
}

beforeEach(() => {
	Object.assign(globalThis, {
		HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
		document: { createElement: vi.fn(() => createMockCanvas()) },
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("WebcamOverlayLayer frame cache", () => {
	it("renders non-video webcam frames directly for default crop regions", () => {
		const layer = createWebcamLayer({ cropRegion: { x: 0, y: 0, width: 1, height: 1 } });
		const liveSource = {};

		const renderableSource = layer.resolveRenderableWebcamSource(liveSource, 1280, 720, true);

		expect(renderableSource).toMatchObject({
			source: liveSource,
			width: 1280,
			height: 720,
			mode: "live",
		});
		expect(layer.frameCacheCanvas).toBeNull();
	});

	it("uses a cache-backed source for cropped webcam regions", () => {
		const layer = createWebcamLayer({
			cropRegion: { x: 0.25, y: 0, width: 0.5, height: 1 },
		});
		const liveSource = {};

		const renderableSource = layer.resolveRenderableWebcamSource(liveSource, 1280, 720, true);

		expect(renderableSource?.source).toBe(layer.frameCacheCanvas);
		expect(renderableSource).toMatchObject({
			width: 640,
			height: 720,
			mode: "cached",
		});
		expect(layer.frameCacheCtx.drawImage).toHaveBeenCalledWith(
			liveSource,
			320,
			0,
			640,
			720,
			0,
			0,
			640,
			720,
		);
	});

	it("snapshots media-element webcam frames into the cache before rendering", () => {
		const layer = createWebcamLayer({ cropRegion: { x: 0, y: 0, width: 1, height: 1 } });
		class MockHtmlVideoElement {
			currentTime = 4;
			readyState = 2;
			seeking = false;
			videoWidth = 640;
			videoHeight = 360;
			duration = Number.NaN;
		}
		vi.stubGlobal("HTMLVideoElement", MockHtmlVideoElement);
		const webcamVideoElement = new MockHtmlVideoElement();

		const renderableSource = layer.resolveRenderableWebcamSource(
			webcamVideoElement,
			640,
			360,
			true,
		);

		expect(renderableSource?.source).toBe(layer.frameCacheCanvas);
		expect(layer.frameCacheCtx.drawImage).toHaveBeenCalledWith(
			webcamVideoElement,
			0,
			0,
			640,
			360,
			0,
			0,
			640,
			360,
		);
	});

	it("renders decoder-backed webcam frames directly for the default crop region", () => {
		const layer = createWebcamLayer({ cropRegion: { x: 0, y: 0, width: 1, height: 1 } });
		class MockVideoFrame {}
		vi.stubGlobal("VideoFrame", MockVideoFrame);
		const webcamFrame = new MockVideoFrame();

		const renderableSource = layer.resolveRenderableWebcamSource(webcamFrame, 640, 360, true);

		expect(renderableSource?.source).toBe(webcamFrame);
		expect(layer.frameCacheCanvas).toBeNull();
	});
});

describe("WebcamOverlayLayer live frames", () => {
	function webcamSourceAt(
		lastSyncedTime: number,
		videoElement: Record<string, unknown>,
	): ExportWebcamSource {
		const source = new ExportWebcamSource("file:///tmp/webcam.webm", { timeOffsetMs: 500 });
		Object.assign(source, { lastSyncedTime, videoElement });
		return source;
	}

	it("keeps the webcam live when sync uses an offset timeline", () => {
		const layer = createWebcamLayer({ timeOffsetMs: 500 });
		const source = webcamSourceAt(9.5, {
			readyState: 2,
			seeking: false,
			videoWidth: 640,
			videoHeight: 360,
			duration: Number.NaN,
		});

		layer.update(10, source, 1);

		expect(layer.rootContainer.visible).toBe(true);
		expect(layer.sprite).toBeTruthy();
	});

	it("keeps the webcam live when the media element time is current but lastSyncedWebcamTime is stale", () => {
		const layer = createWebcamLayer({ timeOffsetMs: 500 });
		const source = webcamSourceAt(8, {
			currentTime: 9.5,
			readyState: 2,
			seeking: false,
			videoWidth: 640,
			videoHeight: 360,
			duration: Number.NaN,
		});

		layer.update(10, source, 1);

		expect(layer.rootContainer.visible).toBe(true);
		expect(layer.sprite).toBeTruthy();
	});
});
