import { getLocalMediaServerPath } from "./localMediaUrl";
import { resolveAvailableWallpaperPath } from "./wallpapers";

function encodeRelativeAssetPath(relativePath: string): string {
	return relativePath
		.replace(/^\/+/, "")
		.split("/")
		.filter(Boolean)
		.map((part) => encodeURIComponent(part))
		.join("/");
}

function ensureTrailingSlash(value: string): string {
	return value.endsWith("/") ? value : `${value}/`;
}

function toFileUrl(filePath: string): string {
	const absolutePath = filePath.startsWith("/") ? filePath : `/${filePath}`;
	return `file://${absolutePath
		.split("/")
		.map((segment) => (segment ? encodeURIComponent(segment) : ""))
		.join("/")}`;
}

function isAbsoluteLocalAssetPath(asset: string): boolean {
	return asset.startsWith("/");
}

export async function getAssetPath(relativePath: string): Promise<string> {
	const encodedRelativePath = encodeRelativeAssetPath(relativePath);
	const isWebContext =
		typeof window !== "undefined" && Boolean(window.location?.protocol?.startsWith("http"));

	try {
		if (typeof window !== "undefined") {
			if (typeof window.electronAPI?.getAssetBasePath === "function") {
				const base = await window.electronAPI.getAssetBasePath();
				if (base) {
					return new URL(encodedRelativePath, ensureTrailingSlash(base)).toString();
				}
			}
		}
	} catch (error) {
		if (!isWebContext) {
			throw error;
		}
	}

	if (isWebContext) {
		// Dev and browser contexts serve public assets from the site root. Packaged
		// Electron windows resolve above to the single extraResources asset copy.
		return `/${encodedRelativePath}`;
	}

	throw new Error(`Failed to resolve asset base path for ${relativePath}`);
}

/** Inline data, remote URLs, colours and gradients: backgrounds that need no resolving. */
const AS_IS_IMAGE_PREFIXES = ["data:", "http", "#", "linear-gradient", "radial-gradient"];
/** Blob, data, file and remote URLs: video sources that already play as they are. */
const AS_IS_VIDEO_PREFIXES = ["blob:", "data:", "file://", "http"];

function isRenderableAsIs(asset: string): boolean {
	return !asset || AS_IS_IMAGE_PREFIXES.some((prefix) => asset.startsWith(prefix));
}

const BASE64_CHUNK_SIZE = 0x8000;
const localFileDataUrlCache = new Map<string, string>();

function toLocalFilePath(resourceUrl: string) {
	if (!resourceUrl.startsWith("file://")) {
		return null;
	}

	return decodeURIComponent(resourceUrl.replace(/^file:\/\//, ""));
}

const IMAGE_MIME_TYPES: ReadonlyArray<readonly [extension: string, mimeType: string]> = [
	[".png", "image/png"],
	[".webp", "image/webp"],
	[".gif", "image/gif"],
	[".svg", "image/svg+xml"],
	[".avif", "image/avif"],
];

/** The image type a local asset is embedded as; anything else is treated as JPEG. */
function getMimeTypeForAsset(resourceUrl: string) {
	const normalized = resourceUrl.split("?")[0].toLowerCase();
	const match = IMAGE_MIME_TYPES.find(([extension]) => normalized.endsWith(extension));
	return match?.[1] ?? "image/jpeg";
}

function toBase64(bytes: Uint8Array) {
	let binary = "";

	for (let index = 0; index < bytes.length; index += BASE64_CHUNK_SIZE) {
		const chunk = bytes.subarray(index, index + BASE64_CHUNK_SIZE);
		binary += String.fromCodePoint(...chunk);
	}

	return btoa(binary);
}

async function resolveAssetLocation(asset: string): Promise<string> {
	if (isBundledAssetPath(asset)) return getAssetPath(asset.replace(/^\//, ""));
	if (isAbsoluteLocalAssetPath(asset)) return toFileUrl(asset);
	return asset;
}

export async function getRenderableAssetUrl(asset: string): Promise<string> {
	if (isRenderableAsIs(asset)) {
		return asset;
	}

	const availableAsset = await resolveAvailableWallpaperPath(asset);
	const resolvedAsset = await resolveAssetLocation(availableAsset);

	const localFilePath = toLocalFilePath(resolvedAsset);
	if (!localFilePath || typeof window === "undefined" || !window.electronAPI?.readLocalFile) {
		return resolvedAsset;
	}

	const cached = localFileDataUrlCache.get(resolvedAsset);
	if (cached) {
		return cached;
	}

	try {
		const result = await window.electronAPI.readLocalFile(localFilePath);
		if (!result.success || !result.data) {
			return resolvedAsset;
		}

		const bytes = result.data instanceof Uint8Array ? result.data : new Uint8Array(result.data);
		const dataUrl = `data:${getMimeTypeForAsset(localFilePath)};base64,${toBase64(bytes)}`;
		localFileDataUrlCache.set(resolvedAsset, dataUrl);
		return dataUrl;
	} catch {
		return resolvedAsset;
	}
}

async function resolveLocalMediaUrl(filePath: string): Promise<string> {
	if (typeof window !== "undefined" && window.electronAPI?.getLocalMediaUrl) {
		try {
			const result = await window.electronAPI.getLocalMediaUrl(filePath);
			if (result.success && result.url) {
				return result.url;
			}
		} catch {
			// Fall through to a file URL when the main process refuses the path.
		}
	}

	return toFileUrl(filePath);
}

function isBundledAssetPath(asset: string): boolean {
	return asset.startsWith("/wallpapers/") || asset.startsWith("/app-icons/");
}

/** A video source URL: user files go through `toLocalUrl`, bundled paths resolve to the app. */
async function resolveVideoUrl(
	asset: string,
	toLocalUrl: (filePath: string) => string | Promise<string>,
): Promise<string> {
	if (!asset || AS_IS_VIDEO_PREFIXES.some((prefix) => asset.startsWith(prefix))) {
		return asset;
	}

	if (isAbsoluteLocalAssetPath(asset) && !isBundledAssetPath(asset)) {
		return toLocalUrl(asset);
	}

	if (asset.startsWith("/") && !asset.startsWith("//")) {
		return getAssetPath(asset.replace(/^\/+/, ""));
	}

	return asset;
}

export async function getRenderableVideoUrl(asset: string): Promise<string> {
	const serverPath = getLocalMediaServerPath(asset);
	if (serverPath) return resolveLocalMediaUrl(serverPath);
	return resolveVideoUrl(asset, resolveLocalMediaUrl);
}

export async function getExportableVideoUrl(asset: string): Promise<string> {
	return resolveVideoUrl(asset, toFileUrl);
}

// ---------------------------------------------------------------------------
// Wallpaper thumbnail helper — generates a tiny JPEG thumbnail via the main
// process (nativeImage resize) and returns a data URL for fast grid rendering.
// Concurrency is capped to avoid OOM from loading many full-res images at once.
// ---------------------------------------------------------------------------

const thumbnailCache = new Map<string, string>();

const THUMB_CONCURRENCY = 3;
let thumbActive = 0;
const thumbQueue: Array<() => void> = [];

function acquireThumbSlot(): Promise<void> {
	if (thumbActive < THUMB_CONCURRENCY) {
		thumbActive++;
		return Promise.resolve();
	}
	return new Promise<void>((resolve) => thumbQueue.push(resolve));
}

function releaseThumbSlot(): void {
	const next = thumbQueue.shift();
	if (next) {
		next();
	} else {
		thumbActive--;
	}
}

export async function getWallpaperThumbnailUrl(asset: string): Promise<string> {
	if (isRenderableAsIs(asset)) {
		return asset;
	}

	const cached = thumbnailCache.get(asset);
	if (cached) return cached;

	const localFilePath =
		(asset.startsWith("/wallpapers/") ? asset : null) ??
		toLocalFilePath(
			asset.startsWith("/") && !asset.startsWith("//")
				? await getAssetPath(asset.replace(/^\//, ""))
				: asset,
		);
	if (
		!localFilePath ||
		typeof window === "undefined" ||
		!window.electronAPI?.generateWallpaperThumbnail
	) {
		return getRenderableAssetUrl(asset);
	}

	await acquireThumbSlot();
	try {
		const result = await window.electronAPI.generateWallpaperThumbnail(localFilePath);
		if (!result.success || !result.data) {
			return getRenderableAssetUrl(asset);
		}
		const bytes = result.data instanceof Uint8Array ? result.data : new Uint8Array(result.data);
		const dataUrl = `data:image/jpeg;base64,${toBase64(bytes)}`;
		thumbnailCache.set(asset, dataUrl);
		return dataUrl;
	} catch {
		return getRenderableAssetUrl(asset);
	} finally {
		releaseThumbSlot();
	}
}
