import {
	getAssetPath,
	getExportableVideoUrl,
	getRenderableAssetUrl,
	getRenderableVideoUrl,
} from "@/lib/assetPath";
import {
	DEFAULT_WALLPAPER_PATH,
	DEFAULT_WALLPAPER_RELATIVE_PATH,
	isVideoWallpaperSource,
} from "@/lib/wallpapers";
import { paintCssGradient, parseCssGradient } from "./cssGradient";

/**
 * The scene background (`frame.wallpaper`): a CSS colour or gradient, an image, or a looping
 * video. The preview shows it with CSS and a <video>; export paints it into the Pixi scene.
 * Both resolve the stored value here.
 */

export type WallpaperKind = "image" | "video" | "style";

export interface ResolvedWallpaper {
	url: string;
	kind: WallpaperKind;
}

/** A hex colour or a CSS gradient, drawn without loading anything. */
export function isWallpaperStyle(wallpaper: string): boolean {
	return (
		wallpaper.startsWith("#") ||
		wallpaper.startsWith("linear-gradient") ||
		wallpaper.startsWith("radial-gradient")
	);
}

/** A URL or path an image element can load (as opposed to a CSS value). */
export function isWallpaperImageUrl(wallpaper: string): boolean {
	return (
		wallpaper.startsWith("file://") ||
		wallpaper.startsWith("data:") ||
		wallpaper.startsWith("/") ||
		wallpaper.startsWith("http")
	);
}

/** Resolves a wallpaper for the preview (the default image when none is set). */
export async function resolvePreviewWallpaper(wallpaper: string): Promise<ResolvedWallpaper> {
	try {
		if (!wallpaper) {
			return { url: await getAssetPath(DEFAULT_WALLPAPER_RELATIVE_PATH), kind: "image" };
		}
		if (isWallpaperStyle(wallpaper)) {
			return { url: wallpaper, kind: "style" };
		}
		if (isVideoWallpaperSource(wallpaper)) {
			return { url: await getRenderableVideoUrl(wallpaper), kind: "video" };
		}
		// A data URL (custom uploaded image) is used as is.
		if (wallpaper.startsWith("data:")) {
			return { url: wallpaper, kind: "image" };
		}
		if (
			wallpaper.startsWith("http") ||
			wallpaper.startsWith("file://") ||
			wallpaper.startsWith("/")
		) {
			return { url: await getRenderableAssetUrl(wallpaper), kind: "image" };
		}
		return {
			url: await getRenderableAssetUrl(await getAssetPath(wallpaper.replace(/^\//, ""))),
			kind: "image",
		};
	} catch {
		return {
			url: wallpaper || DEFAULT_WALLPAPER_PATH,
			kind: isVideoWallpaperSource(wallpaper || "") ? "video" : "image",
		};
	}
}

/** Resolves a wallpaper for export: video URLs the decoder can read, file URLs for images. */
export async function resolveExportWallpaper(wallpaper: string): Promise<string> {
	if (!wallpaper) {
		return wallpaper;
	}

	if (isVideoWallpaperSource(wallpaper)) {
		return getExportableVideoUrl(wallpaper);
	}

	if (isWallpaperStyle(wallpaper)) {
		return wallpaper;
	}

	const looksLikeAbsoluteFilePath =
		wallpaper.startsWith("/") &&
		!wallpaper.startsWith("//") &&
		!wallpaper.startsWith("/wallpapers/") &&
		!wallpaper.startsWith("/app-icons/");

	const wallpaperAsset = looksLikeAbsoluteFilePath ? `file://${encodeURI(wallpaper)}` : wallpaper;
	return getRenderableAssetUrl(wallpaperAsset);
}

/** The URL an export decodes a resolved video wallpaper from. */
export async function resolveExportWallpaperVideoUrl(wallpaper: string): Promise<string> {
	return wallpaper.startsWith("/") && !wallpaper.startsWith("//")
		? getAssetPath(wallpaper.replace(/^\//, ""))
		: wallpaper;
}

/** The URL an export loads a resolved image wallpaper from. */
export async function resolveExportWallpaperImageUrl(wallpaper: string): Promise<string> {
	if (
		wallpaper.startsWith("file://") ||
		wallpaper.startsWith("data:") ||
		wallpaper.startsWith("http")
	) {
		return wallpaper;
	}

	const resolved = await getAssetPath(wallpaper.replace(/^\/+/, ""));
	if (resolved.startsWith("/") && window.location.protocol.startsWith("http")) {
		return `${window.location.origin}${resolved}`;
	}

	return resolved;
}

/**
 * Paints a colour or gradient wallpaper over the whole canvas as the preview's CSS draws it
 * (black for a gradient it cannot draw).
 */
export function paintWallpaperStyle(
	ctx: CanvasRenderingContext2D,
	wallpaper: string,
	width: number,
	height: number,
): void {
	if (wallpaper.startsWith("linear-gradient") || wallpaper.startsWith("radial-gradient")) {
		const gradient = parseCssGradient(wallpaper);
		try {
			if (gradient) {
				paintCssGradient(ctx, gradient, width, height);
				return;
			}
		} catch {
			// A colour the canvas rejects: fall through to black.
		}
		ctx.fillStyle = "#000000";
		ctx.fillRect(0, 0, width, height);
		return;
	}

	ctx.fillStyle = wallpaper;
	ctx.fillRect(0, 0, width, height);
}

/** Draws an image wallpaper scaled to cover the canvas, centred. */
export function drawWallpaperCover(
	ctx: CanvasRenderingContext2D,
	source: CanvasImageSource,
	sourceWidth: number,
	sourceHeight: number,
	targetWidth: number,
	targetHeight: number,
): void {
	const safeSourceWidth = Math.max(1, sourceWidth);
	const safeSourceHeight = Math.max(1, sourceHeight);
	const sourceAspect = safeSourceWidth / safeSourceHeight;
	const targetAspect = targetWidth / targetHeight;

	let drawWidth = targetWidth;
	let drawHeight = targetHeight;
	let drawX = 0;
	let drawY = 0;

	if (sourceAspect > targetAspect) {
		drawHeight = targetHeight;
		drawWidth = drawHeight * sourceAspect;
		drawX = (targetWidth - drawWidth) / 2;
	} else {
		drawWidth = targetWidth;
		drawHeight = drawWidth / sourceAspect;
		drawY = (targetHeight - drawHeight) / 2;
	}

	ctx.clearRect(0, 0, targetWidth, targetHeight);
	ctx.drawImage(source, drawX, drawY, drawWidth, drawHeight);
}
