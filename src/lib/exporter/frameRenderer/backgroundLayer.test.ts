import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	cancelForwardFrameSourceMock,
	destroyForwardFrameSourceMock,
	getForwardFrameAtTimeMock,
	initializeForwardFrameSourceMock,
	resolveMediaElementSourceMock,
} = vi.hoisted(() => ({
	cancelForwardFrameSourceMock: vi.fn(),
	destroyForwardFrameSourceMock: vi.fn(async () => undefined),
	getForwardFrameAtTimeMock: vi.fn(async () => null),
	initializeForwardFrameSourceMock: vi.fn(async () => undefined),
	resolveMediaElementSourceMock: vi.fn(async () => ({
		src: "blob:background",
		revoke: vi.fn(),
	})),
}));

vi.mock("pixi.js", () => ({
	BlurFilter: class {},
	Container: class {
		addChild = vi.fn();
		removeChildren = vi.fn();
	},
	Sprite: class {},
	Texture: { from: vi.fn(() => ({ source: { update: vi.fn() } })) },
}));

vi.mock("@/lib/assetPath", () => ({
	getAssetPath: vi.fn(async (value: string) => value),
	getExportableVideoUrl: vi.fn(async (value: string) => value),
	getRenderableAssetUrl: vi.fn((value: string) => value),
}));

vi.mock("../forwardFrameSource", () => ({
	ForwardFrameSource: class {
		cancel = cancelForwardFrameSourceMock;
		destroy = destroyForwardFrameSourceMock;
		getFrameAtTime = getForwardFrameAtTimeMock;
		initialize = initializeForwardFrameSourceMock;
	},
}));

vi.mock("../localMediaSource", () => ({
	resolveMediaElementSource: resolveMediaElementSourceMock,
}));

import { ExportBackgroundLayer } from "./backgroundLayer";
import type { VideoFrameStager } from "./videoFrameStaging";

function createBackgroundLayer(wallpaper: string) {
	return new ExportBackgroundLayer(
		{ width: 1920, height: 1080, frame: { wallpaper, backgroundBlur: 0 }, resolution: 1 },
		{} as VideoFrameStager,
	) as unknown as ExportBackgroundLayer & {
		videoSource: { forwardFrameSource: unknown; videoElement: unknown } | null;
	};
}

describe("ExportBackgroundLayer video wallpapers", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Object.assign(globalThis, {
			window: globalThis,
			requestAnimationFrame: (callback: FrameRequestCallback) => {
				callback(0);
				return 1;
			},
			cancelAnimationFrame: vi.fn(),
			HTMLMediaElement: {
				HAVE_CURRENT_DATA: 2,
			},
			document: {
				createElement: vi.fn((tag: string) => {
					if (tag !== "video") {
						throw new Error(`Unexpected element requested in test: ${tag}`);
					}
					return {
						duration: 5,
						readyState: 2,
						videoWidth: 1280,
						videoHeight: 720,
						muted: true,
						loop: true,
						playsInline: true,
						preload: "auto",
						src: "",
						currentTime: 0,
						load: vi.fn(),
						pause: vi.fn(),
						addEventListener: vi.fn(),
						removeEventListener: vi.fn(),
					};
				}),
			},
		});
	});

	it("prefers decoder-backed sync for video wallpapers during export", async () => {
		const layer = createBackgroundLayer("/wallpapers/wispysky.mp4");

		await layer.setup();

		expect(initializeForwardFrameSourceMock).toHaveBeenCalledWith("wallpapers/wispysky.mp4");
		expect(resolveMediaElementSourceMock).not.toHaveBeenCalled();
		expect(layer.hasVideoSource()).toBe(true);
		expect(layer.videoSource?.forwardFrameSource).toBeTruthy();
		expect(layer.videoSource?.videoElement).toBeNull();
	});

	it("falls back to media-element sync when video wallpaper packet streaming fails", async () => {
		initializeForwardFrameSourceMock.mockResolvedValue(undefined);
		getForwardFrameAtTimeMock.mockRejectedValueOnce(
			new Error("readAVPacket pipeline failed: Failed after 3 attempts"),
		);
		resolveMediaElementSourceMock.mockResolvedValueOnce({
			src: "blob:background-video",
			revoke: vi.fn(),
		});
		const layer = createBackgroundLayer("/wallpapers/wispysky.mp4");
		// The media element's first frame is shown without staging it.
		const present = vi.spyOn(layer, "presentWallpaperFrame").mockResolvedValue();

		await layer.setup();
		await expect(layer.syncVideoFrame(1)).resolves.toBeUndefined();

		expect(cancelForwardFrameSourceMock).toHaveBeenCalled();
		expect(destroyForwardFrameSourceMock).toHaveBeenCalled();
		expect(resolveMediaElementSourceMock).toHaveBeenCalledWith("wallpapers/wispysky.mp4");
		expect(layer.videoSource?.forwardFrameSource).toBeNull();
		expect(layer.videoSource?.videoElement).toBeTruthy();
		expect(present).toHaveBeenCalled();
	});
});
