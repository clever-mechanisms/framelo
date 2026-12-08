import { WebDemuxer, type WebMediaInfo } from "web-demuxer";
import { fromFileUrl, toFileUrl } from "@/lib/project/projectPersistence";
import { getLocalMediaServerPath } from "../localMediaUrl";

const NOOP = () => undefined;
const REMOTE_MEDIA_URL_PATTERN = /^(https?:|blob:|data:)/i;
const BUNDLED_ASSET_PATH_PREFIXES = ["/wallpapers/", "/app-icons/"];

function isAbsoluteLocalPath(resource: string) {
	return resource.startsWith("/");
}

function isBundledAssetPath(resource: string) {
	return BUNDLED_ASSET_PATH_PREFIXES.some((prefix) => resource.startsWith(prefix));
}

function isLocalMediaServerUrl(resource: string) {
	return getLocalMediaServerPath(resource) !== null;
}

export function getLocalFilePath(resource: string) {
	const localMediaServerPath = getLocalMediaServerPath(resource);
	if (localMediaServerPath) {
		return localMediaServerPath;
	}

	if (/^file:\/\//i.test(resource)) {
		return fromFileUrl(resource);
	}

	if (isBundledAssetPath(resource)) {
		return null;
	}

	return isAbsoluteLocalPath(resource) ? resource : null;
}

function isRemoteMediaResource(resource: string) {
	return REMOTE_MEDIA_URL_PATTERN.test(resource) && !isLocalMediaServerUrl(resource);
}

const MIME_TYPE_BY_EXTENSION = new Map([
	[".mp4", "video/mp4"],
	[".m4v", "video/mp4"],
	[".mov", "video/quicktime"],
	[".webm", "video/webm"],
	[".mkv", "video/x-matroska"],
	[".avi", "video/x-msvideo"],
	[".mp3", "audio/mpeg"],
	[".wav", "audio/wav"],
	[".m4a", "audio/mp4"],
	[".aac", "audio/aac"],
	[".ogg", "audio/ogg"],
	[".opus", "audio/ogg;codecs=opus"],
	[".flac", "audio/flac"],
]);

function inferMimeType(filePath: string) {
	const extension = /\.[^.]*$/.exec(filePath.split("?")[0].toLowerCase())?.[0] ?? "";
	return MIME_TYPE_BY_EXTENSION.get(extension) ?? "application/octet-stream";
}

export async function resolveMediaResourceUrl(resource: string): Promise<string> {
	const localFilePath = getLocalFilePath(resource);
	if (!localFilePath) {
		return resource;
	}

	if (typeof window !== "undefined" && window.electronAPI?.getLocalMediaUrl) {
		try {
			const result = await window.electronAPI.getLocalMediaUrl(localFilePath);
			if (result.success) {
				return result.url;
			}
		} catch {
			// Preserve an existing media URL if the main process refuses the path.
		}
	}

	return /^file:\/\//i.test(resource) || isLocalMediaServerUrl(resource)
		? resource
		: toFileUrl(localFilePath);
}

async function createReadableMediaResourceFile(resource: string): Promise<File> {
	const filename = resource.split("/").pop()?.split("?")[0] || "media";
	const resourceUrl = await resolveMediaResourceUrl(resource);
	const response = await fetch(resourceUrl);
	if (!response.ok) {
		throw new Error(`Failed to load media resource: ${response.status} ${response.statusText}`);
	}

	const blob = await response.blob();
	return new File([blob], filename, { type: blob.type || inferMimeType(filename) });
}

export async function createFallbackDemuxerSource(resource: string): Promise<string | File> {
	// Local media already has a random-access transport: WebDemuxer issues bounded
	// byte-range requests against this URL. Converting it to a File would copy the
	// complete recording through Electron IPC and make memory use scale with file size.
	if (getLocalFilePath(resource)) {
		return resolveMediaResourceUrl(resource);
	}

	return createReadableMediaResourceFile(resource);
}

export async function resolveMediaElementSource(resource: string): Promise<{
	src: string;
	revoke: () => void;
}> {
	if (!resource || isRemoteMediaResource(resource)) {
		return { src: resource, revoke: NOOP };
	}

	return {
		src: await resolveMediaResourceUrl(resource),
		revoke: NOOP,
	};
}

/**
 * Loads `source` into a new web-demuxer and returns its media info. `attach` receives the
 * demuxer before loading so its owner can release it even when loading fails. The wasm URL is
 * relative so it resolves in both dev (http) and packaged (file://) builds.
 */
export async function loadIntoNewWebDemuxer(
	source: string | File,
	attach: (demuxer: WebDemuxer) => void,
): Promise<WebMediaInfo> {
	const demuxer = new WebDemuxer({
		wasmFilePath: new URL("./wasm/web-demuxer.wasm", window.location.href).href,
	});
	attach(demuxer);
	await demuxer.load(source);
	return demuxer.getMediaInfo();
}
