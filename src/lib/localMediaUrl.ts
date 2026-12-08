/**
 * Local media (recordings, webcam, imported audio, sidecars) is served to renderers by the
 * main process through a privileged custom scheme: `framelo-media://local/video?path=<abs path>`.
 * Builds before A4 used a loopback HTTP server (`http://127.0.0.1:<port>/video?path=…`); those
 * URLs are still recognised so old project files and cached state map back to a file path.
 */
export const LOCAL_MEDIA_SCHEME = "framelo-media";
export const LOCAL_MEDIA_HOST = "local";
export const LOCAL_MEDIA_PATHNAME = "/video";

const LEGACY_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

/** URL for an absolute file path; the main process still checks it against its allowlist. */
export function buildLocalMediaUrl(absolutePath: string): string {
	return `${LOCAL_MEDIA_SCHEME}://${LOCAL_MEDIA_HOST}${LOCAL_MEDIA_PATHNAME}?path=${encodeURIComponent(absolutePath)}`;
}

/** True for URLs served by the `framelo-media:` protocol handler (not the legacy server). */
export function isLocalMediaProtocolUrl(resource: string | null | undefined): boolean {
	return typeof resource === "string" && resource.startsWith(`${LOCAL_MEDIA_SCHEME}:`);
}

/**
 * Parses a local media URL (current scheme or legacy loopback server). Returns null for
 * anything else, including remote http(s) URLs.
 */
export function parseLocalMediaUrl(resource: string): URL | null {
	try {
		const url = new URL(resource);
		if (url.pathname !== LOCAL_MEDIA_PATHNAME) return null;
		if (url.protocol === `${LOCAL_MEDIA_SCHEME}:`) {
			return url.hostname === LOCAL_MEDIA_HOST ? url : null;
		}
		return ["http:", "https:"].includes(url.protocol) && LEGACY_LOOPBACK_HOSTS.has(url.hostname)
			? url
			: null;
	} catch {
		return null;
	}
}

/** The file path behind a local media URL. Persist this path, never the URL. */
export function getLocalMediaServerPath(resource: string): string | null {
	const filePath = parseLocalMediaUrl(resource)?.searchParams.get("path");
	return filePath?.startsWith("/") ? filePath : null;
}

/**
 * `crossOrigin` for a media element loading `src`. The custom scheme is cross-origin to every
 * renderer page, and unlike the old loopback server it is not exempted by `webSecurity: false`:
 * without a CORS-mode load, a `<video>` drawn into Pixi/canvas/VideoFrame is tainted. Other
 * sources (blob:, file:, remote) keep their previous no-CORS loads.
 */
export function getLocalMediaCrossOrigin(src: string | null | undefined): "anonymous" | undefined {
	return isLocalMediaProtocolUrl(src) ? "anonymous" : undefined;
}
