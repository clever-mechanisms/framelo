import { type Graphics, Texture } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_DEVICE_FRAME, type DeviceFrameSettings } from "@/lib/scene/frame/deviceFrame";
import {
	DeviceFrameChrome,
	drawDeviceFrameVideoMask,
	getDeviceFrameSceneShapes,
} from "./deviceFrameLayer";
import { applySceneFrame, computePaddedLayout } from "./layoutUtils";

const content = { x: 100, y: 80, width: 640, height: 360, radius: 20 };
const frame = (style: DeviceFrameSettings["style"], patch: Partial<DeviceFrameSettings> = {}) => ({
	...DEFAULT_DEVICE_FRAME,
	style,
	...patch,
});

function createGraphics() {
	const rectFill = vi.fn();
	return {
		visible: true,
		clear: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		closePath: vi.fn(),
		fill: vi.fn(),
		cut: vi.fn(),
		rect: vi.fn(() => ({ fill: rectFill })),
		rectFill,
	};
}

describe("getDeviceFrameSceneShapes", () => {
	it("keeps the old shapes without a frame", () => {
		const shapes = getDeviceFrameSceneShapes(undefined, content);
		expect(shapes).toEqual({
			content,
			card: content,
			decoration: content,
			squareTopCorners: false,
		});
		expect(getDeviceFrameSceneShapes(DEFAULT_DEVICE_FRAME, content)).toEqual(shapes);
	});

	it("wraps the bar styles' card with the shadow and border, rounded like the video", () => {
		const shapes = getDeviceFrameSceneShapes(frame("browser"), content);
		const barHeight = 360 * 0.075;
		expect(shapes.card).toEqual({
			x: 100,
			y: 80 - barHeight,
			width: 640,
			height: 360 + barHeight,
			radius: 20,
		});
		expect(shapes.decoration).toBe(shapes.card);
		expect(shapes.squareTopCorners).toBe(true);
	});

	it("gives the MacBook no card decoration (it bakes its own shadow)", () => {
		const shapes = getDeviceFrameSceneShapes(frame("macbook"), content);
		expect(shapes.decoration).toBeNull();
		expect(shapes.squareTopCorners).toBe(false);
		expect(shapes.card.width).toBeCloseTo(640 + 2 * 0.128 * 360, 9);
		expect(shapes.card.height).toBeCloseTo(360 * 1.136, 9);
	});
});

describe("drawDeviceFrameVideoMask", () => {
	it("squares the video's top corners under a bar", () => {
		const graphics = createGraphics();
		drawDeviceFrameVideoMask(
			graphics as unknown as Graphics,
			getDeviceFrameSceneShapes(frame("macOS"), content),
		);
		expect(graphics.fill).toHaveBeenCalledTimes(1);
		expect(graphics.rect).toHaveBeenCalledWith(100, 80, 640, 180);
		expect(graphics.rectFill).toHaveBeenCalledWith({ color: 0xffffff });
	});

	it("draws only the rounded video without a frame", () => {
		const graphics = createGraphics();
		drawDeviceFrameVideoMask(
			graphics as unknown as Graphics,
			getDeviceFrameSceneShapes(undefined, content),
		);
		expect(graphics.rect).not.toHaveBeenCalled();
		expect(graphics.moveTo).toHaveBeenCalledWith(120, 80);
	});
});

describe("applySceneFrame", () => {
	const layout = computePaddedLayout({
		width: 1280,
		height: 720,
		padding: 20,
		frameInsets: null,
		cropRegion: { x: 0, y: 0, width: 1, height: 1 },
		videoWidth: 1920,
		videoHeight: 1080,
	});
	const border = { enabled: true, width: 2, color: "#FFFFFF", opacity: 1 };

	it("draws the border around the chrome card for bar styles", () => {
		const mask = createGraphics();
		const borderGraphics = createGraphics();
		const { shapes } = applySceneFrame({
			layout,
			borderRadius: 5,
			viewportWidth: 1280,
			maskGraphics: mask as unknown as Graphics,
			borderGraphics: borderGraphics as unknown as Graphics,
			frameBorder: border,
			deviceFrame: frame("windows"),
		});
		expect(borderGraphics.visible).toBe(true);
		// The border ring's outer edge starts above the card's top edge, not the video's.
		const borderPx = 2 * (1280 / 640);
		expect(borderGraphics.moveTo.mock.calls[0]?.[1]).toBeCloseTo(shapes.card.y - borderPx, 9);
		expect(shapes.card.y).toBeLessThan(shapes.content.y);
	});

	it("hides the border for the MacBook and keeps it on the video without a frame", () => {
		const borderGraphics = createGraphics();
		applySceneFrame({
			layout,
			borderRadius: 5,
			viewportWidth: 1280,
			maskGraphics: createGraphics() as unknown as Graphics,
			borderGraphics: borderGraphics as unknown as Graphics,
			frameBorder: border,
			deviceFrame: frame("macbook"),
		});
		expect(borderGraphics.visible).toBe(false);

		const plain = createGraphics();
		applySceneFrame({
			layout,
			borderRadius: 5,
			viewportWidth: 1280,
			maskGraphics: createGraphics() as unknown as Graphics,
			borderGraphics: plain as unknown as Graphics,
			frameBorder: border,
			deviceFrame: DEFAULT_DEVICE_FRAME,
		});
		expect(plain.visible).toBe(true);
		expect(plain.moveTo.mock.calls[0]?.[1]).toBeCloseTo(layout.centerOffsetY - 4, 9);
	});
});

describe("DeviceFrameChrome", () => {
	function createChrome() {
		const rasterize = vi.fn(async (_svg: string, width: number, height: number) => {
			return { width, height } as HTMLCanvasElement;
		});
		const onRasterized = vi.fn();
		const chrome = new DeviceFrameChrome(onRasterized, {
			rasterize,
			createTexture: () => new Texture(),
		});
		return { chrome, rasterize, onRasterized };
	}

	it("stays hidden and rasterizes nothing without a frame", async () => {
		const { chrome, rasterize } = createChrome();
		await chrome.update(DEFAULT_DEVICE_FRAME, getDeviceFrameSceneShapes(undefined, content));
		expect(rasterize).not.toHaveBeenCalled();
		expect(chrome.sprite.visible).toBe(false);
	});

	it("rasterizes once per size and settings, at 2x, clipped to the card corners", async () => {
		const { chrome, rasterize, onRasterized } = createChrome();
		const shapes = getDeviceFrameSceneShapes(frame("macOS", { title: "Demo" }), content);
		await chrome.update(frame("macOS", { title: "Demo" }), shapes);
		await chrome.update(frame("macOS", { title: "Demo" }), shapes);
		expect(rasterize).toHaveBeenCalledTimes(1);
		const [svg, width, height, clip] = rasterize.mock.calls[0] ?? [];
		expect(svg).toContain(">Demo</text>");
		expect(width).toBe(Math.round(shapes.card.width * 2));
		expect(height).toBe(Math.round(shapes.card.height * 2));
		expect(clip).toMatchObject({ x: 0, y: 0, width, height });
		expect(onRasterized).toHaveBeenCalledTimes(1);
		expect(chrome.sprite.visible).toBe(true);
		expect(chrome.sprite.position.x).toBe(shapes.card.x);
		expect(chrome.sprite.position.y).toBe(shapes.card.y);

		await chrome.update(frame("macOS", { title: "Other" }), shapes);
		expect(rasterize).toHaveBeenCalledTimes(2);
		await chrome.update(DEFAULT_DEVICE_FRAME, shapes);
		expect(chrome.sprite.visible).toBe(false);
		chrome.destroy();
	});

	it("does not clip the MacBook body and ignores a stale raster", async () => {
		const { chrome, rasterize } = createChrome();
		const macbook = getDeviceFrameSceneShapes(frame("macbook"), content);
		const first = chrome.update(frame("macbook"), macbook);
		// A newer setting wins over the raster still in flight.
		const second = chrome.update(frame("macbook", { theme: "light" }), macbook);
		await Promise.all([first, second]);
		expect(rasterize).toHaveBeenCalledTimes(2);
		expect(rasterize.mock.calls[0]?.[3]).toBeNull();
		expect(chrome.ready).toBe(second);
		chrome.destroy();
	});

	it("survives its sprite being destroyed with the scene first, and still frees its texture", async () => {
		const { chrome } = createChrome();
		await chrome.update(frame("browser"), getDeviceFrameSceneShapes(frame("browser"), content));
		const texture = chrome.sprite.texture;
		// The scene tears its children down without their textures (STAGE_DESTROY_OPTIONS).
		chrome.sprite.destroy({ texture: false, textureSource: false });
		expect(texture.destroyed).toBe(false);
		expect(() => chrome.destroy()).not.toThrow();
		expect(texture.destroyed).toBe(true);
		expect(() => chrome.destroy()).not.toThrow();
	});

	it("tries again on the next update after a failed raster", async () => {
		const { chrome, rasterize } = createChrome();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		rasterize.mockRejectedValueOnce(new Error("decode failed"));
		const shapes = getDeviceFrameSceneShapes(frame("browser"), content);
		await chrome.update(frame("browser"), shapes);
		expect(chrome.sprite.visible).toBe(false);
		await chrome.update(frame("browser"), shapes);
		expect(rasterize).toHaveBeenCalledTimes(2);
		expect(chrome.sprite.visible).toBe(true);
		warn.mockRestore();
		chrome.destroy();
	});

	/** A rasterizer whose results land only when the test says so. */
	function createDeferredChrome() {
		const resolvers: Array<(canvas: HTMLCanvasElement) => void> = [];
		const rejecters: Array<(error: Error) => void> = [];
		const rasterize = vi.fn(
			(_svg: string, width: number, height: number) =>
				new Promise<HTMLCanvasElement>((resolve, reject) => {
					resolvers.push(() => resolve({ width, height } as HTMLCanvasElement));
					rejecters.push(reject);
				}),
		);
		const onRasterized = vi.fn();
		const chrome = new DeviceFrameChrome(onRasterized, {
			rasterize,
			createTexture: () => new Texture(),
		});
		const land = async (index = resolvers.length - 1) => {
			resolvers[index]?.({} as HTMLCanvasElement);
			await chrome.ready;
		};
		const fail = async (index = rejecters.length - 1) => {
			rejecters[index]?.(new Error("decode failed"));
			await chrome.ready;
		};
		return { chrome, rasterize, onRasterized, land, fail };
	}

	it("never stretches the old chrome onto another style while the new one decodes", async () => {
		const { chrome, land } = createDeferredChrome();
		const browser = getDeviceFrameSceneShapes(frame("browser"), content);
		const update = chrome.update(frame("browser"), browser);
		await land();
		await update;
		const browserTexture = chrome.sprite.texture;

		const macbook = getDeviceFrameSceneShapes(frame("macbook"), content);
		void chrome.update(frame("macbook"), macbook);
		expect(chrome.sprite.visible).toBe(false);
		await land();
		expect(chrome.sprite.visible).toBe(true);
		expect(chrome.sprite.texture).not.toBe(browserTexture);
		expect(browserTexture.destroyed).toBe(true);
		expect(chrome.sprite.position.x).toBe(macbook.card.x);
		expect(chrome.sprite.width).toBe(macbook.card.width);
		chrome.destroy();
	});

	it("scales the old chrome onto a resized card of the same style until the new one lands", async () => {
		const { chrome, rasterize, land } = createDeferredChrome();
		void chrome.update(frame("macOS"), getDeviceFrameSceneShapes(frame("macOS"), content));
		await land();
		const larger = { x: 50, y: 40, width: 960, height: 540, radius: 30 };
		const shapes = getDeviceFrameSceneShapes(frame("macOS"), larger);
		expect(chrome.canShow(frame("macOS"), shapes)).toBe(true);
		void chrome.update(frame("macOS"), shapes);
		expect(rasterize).toHaveBeenCalledTimes(2);
		expect(chrome.sprite.visible).toBe(true);
		expect(chrome.sprite.position.y).toBe(shapes.card.y);
		expect(chrome.sprite.height).toBe(shapes.card.height);
		await land();
		chrome.destroy();
	});

	it("holds a style switch for the scene until its chrome is staged, then swaps at once", async () => {
		const { chrome, rasterize, onRasterized, land } = createDeferredChrome();
		const none = getDeviceFrameSceneShapes(DEFAULT_DEVICE_FRAME, content);
		// Nothing on screen yet: the first layout never waits.
		expect(
			chrome.canShow(frame("windows"), getDeviceFrameSceneShapes(frame("windows"), content)),
		).toBe(true);
		await chrome.update(DEFAULT_DEVICE_FRAME, none);

		const windows = getDeviceFrameSceneShapes(frame("windows"), content);
		expect(chrome.canShow(frame("windows"), windows)).toBe(false);
		void chrome.prepare(frame("windows"), windows);
		void chrome.prepare(frame("windows"), windows);
		expect(rasterize).toHaveBeenCalledTimes(1);
		await land();
		expect(onRasterized).toHaveBeenCalledTimes(1);
		// Staged, not shown: the scene still shows its previous layout.
		expect(chrome.sprite.visible).toBe(false);
		expect(chrome.canShow(frame("windows"), windows)).toBe(true);

		await chrome.update(frame("windows"), windows);
		expect(rasterize).toHaveBeenCalledTimes(1);
		expect(chrome.sprite.visible).toBe(true);
		expect(chrome.sprite.position.y).toBe(windows.card.y);

		// Back to a style shown before: still on hand, no raster and no hold.
		await chrome.update(DEFAULT_DEVICE_FRAME, none);
		expect(chrome.canShow(frame("windows"), windows)).toBe(true);
		await chrome.update(frame("windows"), windows);
		expect(chrome.sprite.visible).toBe(true);
		expect(rasterize).toHaveBeenCalledTimes(1);
		chrome.destroy();
	});

	it("lets a held layout go ahead without chrome when the raster fails", async () => {
		const { chrome, onRasterized, fail } = createDeferredChrome();
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		await chrome.update(DEFAULT_DEVICE_FRAME, getDeviceFrameSceneShapes(undefined, content));
		const browser = getDeviceFrameSceneShapes(frame("browser"), content);
		void chrome.prepare(frame("browser"), browser);
		await fail();
		expect(onRasterized).toHaveBeenCalledTimes(1);
		expect(chrome.canShow(frame("browser"), browser)).toBe(true);
		// The applied layout tries again, without waking the scene again on a second failure.
		void chrome.update(frame("browser"), browser);
		await fail();
		expect(onRasterized).toHaveBeenCalledTimes(1);
		warn.mockRestore();
		chrome.destroy();
	});

	it("frees the previous texture when a new raster replaces it", async () => {
		const { chrome } = createChrome();
		const shapes = getDeviceFrameSceneShapes(frame("browser"), content);
		await chrome.update(frame("browser"), shapes);
		const first = chrome.sprite.texture;
		await chrome.update(frame("browser", { theme: "light" }), shapes);
		expect(first.destroyed).toBe(true);
		expect(chrome.sprite.texture.destroyed).toBe(false);
		chrome.destroy();
	});
});
