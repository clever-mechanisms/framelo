import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/assetPath", () => ({
	getAssetPath: vi.fn(async (value: string) => `asset:/${value}`),
	getExportableVideoUrl: vi.fn(async (value: string) => `exportable:${value}`),
	getRenderableAssetUrl: vi.fn(async (value: string) => `renderable:${value}`),
	getRenderableVideoUrl: vi.fn(async (value: string) => `renderable-video:${value}`),
}));

import {
	isWallpaperImageUrl,
	isWallpaperStyle,
	paintWallpaperStyle,
	resolveExportWallpaper,
	resolveExportWallpaperVideoUrl,
	resolvePreviewWallpaper,
} from "./wallpaper";

function createContext() {
	const stops: Array<[number, string]> = [];
	const gradient = {
		addColorStop: (offset: number, color: string) => stops.push([offset, color]),
	};
	const ctx = {
		fillStyle: "" as unknown,
		fills: [] as unknown[],
		createLinearGradient: vi.fn(() => gradient),
		createRadialGradient: vi.fn(() => gradient),
		fillRect: vi.fn(() => ctx.fills.push(ctx.fillStyle)),
	};
	return { ctx, gradient, stops };
}

describe("wallpaper kinds", () => {
	it("treats hex colours and gradients as styles", () => {
		expect(isWallpaperStyle("#112233")).toBe(true);
		expect(isWallpaperStyle("linear-gradient(to right, #000, #fff)")).toBe(true);
		expect(isWallpaperStyle("radial-gradient(#000, #fff)")).toBe(true);
		expect(isWallpaperStyle("/wallpapers/tahoe-light.jpg")).toBe(false);
	});

	it("recognises loadable image URLs", () => {
		for (const url of [
			"file:///a.png",
			"data:image/png;base64,x",
			"/wallpapers/a.jpg",
			"https://x/a.jpg",
		]) {
			expect(isWallpaperImageUrl(url)).toBe(true);
		}
		expect(isWallpaperImageUrl("#fff")).toBe(false);
	});
});

describe("resolvePreviewWallpaper", () => {
	it("resolves each kind for the preview", async () => {
		await expect(resolvePreviewWallpaper("")).resolves.toEqual({
			url: "asset:/wallpapers/tahoe-light.jpg",
			kind: "image",
		});
		await expect(resolvePreviewWallpaper("#123456")).resolves.toEqual({
			url: "#123456",
			kind: "style",
		});
		await expect(resolvePreviewWallpaper("/wallpapers/wispysky.mp4")).resolves.toEqual({
			url: "renderable-video:/wallpapers/wispysky.mp4",
			kind: "video",
		});
		await expect(resolvePreviewWallpaper("data:image/png;base64,x")).resolves.toEqual({
			url: "data:image/png;base64,x",
			kind: "image",
		});
		await expect(resolvePreviewWallpaper("/Users/me/bg.png")).resolves.toEqual({
			url: "renderable:/Users/me/bg.png",
			kind: "image",
		});
		await expect(resolvePreviewWallpaper("wallpapers/a.jpg")).resolves.toEqual({
			url: "renderable:asset:/wallpapers/a.jpg",
			kind: "image",
		});
	});
});

describe("resolveExportWallpaper", () => {
	it("turns absolute file paths into file URLs and keeps bundled paths", async () => {
		await expect(resolveExportWallpaper("/Users/me/my bg.png")).resolves.toBe(
			"renderable:file:///Users/me/my%20bg.png",
		);
		await expect(resolveExportWallpaper("/wallpapers/a.jpg")).resolves.toBe(
			"renderable:/wallpapers/a.jpg",
		);
		await expect(resolveExportWallpaper("#000")).resolves.toBe("#000");
		await expect(resolveExportWallpaper("/wallpapers/wispysky.mp4")).resolves.toBe(
			"exportable:/wallpapers/wispysky.mp4",
		);
		await expect(resolveExportWallpaper("")).resolves.toBe("");
	});

	it("loads root-relative video URLs as bundled assets", async () => {
		await expect(resolveExportWallpaperVideoUrl("/wallpapers/wispysky.mp4")).resolves.toBe(
			"asset:/wallpapers/wispysky.mp4",
		);
		await expect(resolveExportWallpaperVideoUrl("file:///a.mp4")).resolves.toBe(
			"file:///a.mp4",
		);
	});
});

describe("paintWallpaperStyle", () => {
	it("fills a colour", () => {
		const { ctx } = createContext();
		paintWallpaperStyle(ctx as unknown as CanvasRenderingContext2D, "#123456", 100, 50);
		expect(ctx.fills).toEqual(["#123456"]);
		expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 100, 50);
	});

	it("paints a linear gradient along its CSS direction with every stop", () => {
		const { ctx, gradient, stops } = createContext();
		paintWallpaperStyle(
			ctx as unknown as CanvasRenderingContext2D,
			"linear-gradient(to right, rgba(255, 0, 0, 0.5), #0000ff)",
			100,
			50,
		);
		const [x0, y0, x1, y1] = ctx.createLinearGradient.mock.calls[0] as unknown as number[];
		expect([x0, y0, x1, y1].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([
			0, 25, 100, 25,
		]);
		expect(stops).toEqual([
			[0, "rgba(255, 0, 0, 0.5)"],
			[1, "#0000ff"],
		]);
		expect(ctx.fills).toEqual([gradient]);
	});

	it("paints black for a malformed gradient", () => {
		const { ctx } = createContext();
		paintWallpaperStyle(ctx as unknown as CanvasRenderingContext2D, "radial-gradient", 10, 10);
		expect(ctx.fills).toEqual(["#000000"]);
	});

	it("paints black when the canvas rejects a colour", () => {
		const { ctx, gradient } = createContext();
		gradient.addColorStop = () => {
			throw new SyntaxError("bad colour");
		};
		paintWallpaperStyle(
			ctx as unknown as CanvasRenderingContext2D,
			"linear-gradient(nope, #fff)",
			10,
			10,
		);
		expect(ctx.fills).toEqual(["#000000"]);
	});
});
