import { LOCAL_MEDIA_HOST, LOCAL_MEDIA_SCHEME } from "../localMediaUrl";

/** Hosts of the pre-A4 loopback media server, still found in old project files. */
const LOOPBACK_MEDIA_SERVER_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function isAbsoluteLocalPath(resource: string): boolean {
	return resource.startsWith("/");
}

function fromFileUrl(resource: string): string {
	try {
		const url = new URL(resource);
		return decodeURIComponent(url.pathname);
	} catch {
		const rawFallbackPath = resource.replace(/^file:\/\//i, "");
		try {
			return decodeURIComponent(rawFallbackPath);
		} catch {
			// Keep raw best-effort path if percent decoding fails.
			return rawFallbackPath;
		}
	}
}

function isLocalMediaUrl(url: URL): boolean {
	if (url.protocol === `${LOCAL_MEDIA_SCHEME}:`) {
		return url.hostname === LOCAL_MEDIA_HOST;
	}
	return (
		/^https?:$/i.test(url.protocol) &&
		LOOPBACK_MEDIA_SERVER_HOSTS.has(url.hostname.toLowerCase())
	);
}

function getLocalMediaUrlPath(resource: string): string | null {
	try {
		const url = new URL(resource);
		if (url.pathname !== "/video" || !isLocalMediaUrl(url)) {
			return null;
		}

		const pathParam = url.searchParams.get("path");
		if (!pathParam) {
			return null;
		}

		if (/^file:\/\//i.test(pathParam)) {
			return fromFileUrl(pathParam);
		}

		return isAbsoluteLocalPath(pathParam) ? pathParam : null;
	} catch {
		return null;
	}
}

function getPathBaseName(filePath: string): string {
	const segments = filePath.split("/").filter(Boolean);
	return segments.at(-1) ?? "";
}

export function getLocalFilePathFromResource(resource: string): string | null {
	if (!resource) {
		return null;
	}

	if (/^file:\/\//i.test(resource)) {
		return fromFileUrl(resource);
	}

	const mediaUrlPath = getLocalMediaUrlPath(resource);
	if (mediaUrlPath) {
		return mediaUrlPath;
	}

	return isAbsoluteLocalPath(resource) ? resource : null;
}

export function getResourceFileName(resource: string, fallback: string): string {
	const localFilePath = getLocalFilePathFromResource(resource);
	if (localFilePath) {
		const fileName = getPathBaseName(localFilePath);
		if (fileName) {
			return fileName;
		}
	}

	try {
		const url = new URL(resource);
		const fileName = getPathBaseName(decodeURIComponent(url.pathname));
		if (fileName) {
			return fileName;
		}
	} catch {
		// Ignore parse errors and fall back to the provided default.
	}

	return fallback;
}
