import { describe, expect, it } from "vitest";
import {
	isWallpaperImageUrl,
	resolveExportWallpaper,
	resolveExportWallpaperImageUrl,
	resolvePreviewWallpaper,
} from "@/lib/scene/compositor/wallpaper";
import { getResetWallpaper } from "./BackgroundSection";
import { CUSTOM_WALLPAPER_ACCEPT, isValidCustomWallpaperFile } from "./wallpaperUpload";

describe("custom wallpaper file validation", () => {
	it("accepts JPG, JPEG, PNG, and WebP MIME types", () => {
		expect(isValidCustomWallpaperFile({ type: "image/jpeg", name: "bg.jpg" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "image/jpg", name: "bg.jpeg" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "image/png", name: "brand.png" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "image/webp", name: "hero.webp" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "IMAGE/PNG", name: "BRAND.PNG" })).toBe(true);
	});

	it("falls back to file extension when the browser omits MIME type", () => {
		expect(isValidCustomWallpaperFile({ type: "", name: "wallpaper.png" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "", name: "wallpaper.webp" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "", name: "photo.jpg" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "", name: "photo.JPEG" })).toBe(true);
		expect(isValidCustomWallpaperFile({ type: "", name: "anim.gif" })).toBe(false);
		expect(isValidCustomWallpaperFile({ type: "", name: "vector.svg" })).toBe(false);
	});

	it("rejects unsupported MIME types even if the filename looks like an image", () => {
		expect(isValidCustomWallpaperFile({ type: "image/gif", name: "fake.png" })).toBe(false);
		expect(isValidCustomWallpaperFile({ type: "image/svg+xml", name: "icon.svg" })).toBe(false);
		expect(isValidCustomWallpaperFile({ type: "video/mp4", name: "clip.mp4" })).toBe(false);
		expect(isValidCustomWallpaperFile({ type: "application/pdf", name: "doc.pdf" })).toBe(
			false,
		);
		expect(isValidCustomWallpaperFile({ type: "", name: "" })).toBe(false);
	});

	it("advertises JPG, PNG, and WebP in the file input accept attribute", () => {
		for (const token of [
			".jpg",
			".jpeg",
			".png",
			".webp",
			"image/jpeg",
			"image/png",
			"image/webp",
		]) {
			expect(CUSTOM_WALLPAPER_ACCEPT).toContain(token);
		}
	});
});

describe("PNG and WebP wallpaper data URL rendering in preview and export", () => {
	const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
	const webpDataUrl = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ";

	it("resolves PNG and WebP data URLs cleanly for preview and export", async () => {
		for (const dataUrl of [pngDataUrl, webpDataUrl]) {
			expect(isWallpaperImageUrl(dataUrl)).toBe(true);
			await expect(resolvePreviewWallpaper(dataUrl)).resolves.toEqual({
				url: dataUrl,
				kind: "image",
			});
			await expect(resolveExportWallpaper(dataUrl)).resolves.toBe(dataUrl);
			await expect(resolveExportWallpaperImageUrl(dataUrl)).resolves.toBe(dataUrl);
			expect(getResetWallpaper(dataUrl, [dataUrl])).toBe(dataUrl);
		}
	});
});
