import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { type CustomScheme, protocol, type Session, session } from "electron";
import {
	buildLocalMediaUrl,
	LOCAL_MEDIA_HOST,
	LOCAL_MEDIA_PATHNAME,
	LOCAL_MEDIA_SCHEME,
} from "../src/lib/localMediaUrl";
import { approvedLocalReadPaths } from "./ipcCore/state";
import { getMediaContentType } from "./mediaTypes";

/**
 * Editor media is served through `framelo-media://` instead of a loopback HTTP server: no TCP
 * hop, no port, and no request reaches media outside `approvedLocalReadPaths`.
 *
 * - `standard`: parse like http (host, path, query) so `?path=` survives.
 * - `secure`: a secure context, so it is never blocked as mixed content.
 * - `stream`: `<video>`/`<audio>` read the body progressively (Range requests).
 * - `supportFetchAPI`: `fetch()` (WebCodecs demux, waveform decode, export reads) can use it.
 * - `corsEnabled`: every renderer origin (dev server, packaged renderer server, file:) is
 *   cross-origin to this scheme. Without it, `fetch()` fails and CORS-mode media loads
 *   (`crossOrigin="anonymous"`, needed so frames drawn into Pixi/canvas are not tainted) error
 *   out, even in windows with `webSecurity: false`. Responses carry `Access-Control-Allow-Origin`.
 * - no `bypassCSP`: the app ships no Content-Security-Policy.
 *
 * Access control is the path allowlist, not CORS: Electron (43) forwards no `Origin` header to
 * the handler and does not check `Access-Control-Allow-Origin` on custom-protocol responses, so
 * any page in the default session could read approved files. Only Framelo's own pages run
 * there (navigation and `window.open` are confined by `hardenWebContentsNavigation`; no
 * webviews or iframes). Unlike the old loopback server, nothing outside the app can reach it.
 */
const MEDIA_PROTOCOL_SCHEME: CustomScheme = {
	scheme: LOCAL_MEDIA_SCHEME,
	privileges: {
		standard: true,
		secure: true,
		stream: true,
		supportFetchAPI: true,
		corsEnabled: true,
	},
};

/**
 * Chunk size for file reads. Each chunk crosses from Node into Chromium once, so fewer, larger
 * chunks cost the main process less per seek than the 64 KiB default.
 */
const MEDIA_READ_CHUNK_BYTES = 512 * 1024;

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
} as const;

export function resolveHttpByteRange(
	rangeHeader: string,
	fileSize: number,
): { start: number; end: number } | null {
	const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
	if (!match || (!match[1] && !match[2])) {
		return null;
	}

	if (fileSize === 0) {
		return null;
	}

	if (!match[1] && match[2]) {
		// Suffix range: bytes=-500
		const suffixLength = Number.parseInt(match[2], 10);
		if (Number.isNaN(suffixLength) || suffixLength <= 0) {
			return null;
		}

		return {
			start: Math.max(0, fileSize - suffixLength),
			end: fileSize - 1,
		};
	}

	const start = Number.parseInt(match[1], 10);
	if (Number.isNaN(start) || start < 0 || start >= fileSize) {
		return null;
	}

	const requestedEnd = match[2] ? Number.parseInt(match[2], 10) : fileSize - 1;
	if (Number.isNaN(requestedEnd) || requestedEnd < start) {
		return null;
	}

	return {
		start,
		end: Math.min(requestedEnd, fileSize - 1),
	};
}

async function resolveRealPath(filePath: string): Promise<string | null> {
	try {
		return await fs.realpath(path.resolve(filePath));
	} catch {
		return null;
	}
}

export function isAllowedMediaPath(realPath: string): boolean {
	return approvedLocalReadPaths.has(realPath);
}

function textResponse(status: number, body: string): Response {
	return new Response(body, {
		status,
		headers: { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
	});
}

/**
 * Always bounded by the size the headers announced: a recording that is still being written
 * would otherwise stream past `Content-Length`.
 */
function fileBody(filePath: string, range: { start: number; end: number }): ReadableStream {
	const stream = createReadStream(filePath, {
		...range,
		highWaterMark: MEDIA_READ_CHUNK_BYTES,
	});
	return Readable.toWeb(stream) as ReadableStream;
}

const ALLOWED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function handleMediaProtocolRequest(request: Request): Promise<Response> {
	try {
		if (!ALLOWED_METHODS.has(request.method)) {
			return new Response(null, {
				status: 405,
				headers: { ...CORS_HEADERS, Allow: "GET, HEAD, OPTIONS" },
			});
		}

		const url = new URL(request.url);
		if (
			url.protocol !== `${LOCAL_MEDIA_SCHEME}:` ||
			url.hostname !== LOCAL_MEDIA_HOST ||
			url.pathname !== LOCAL_MEDIA_PATHNAME
		) {
			return textResponse(404, "Not Found");
		}

		const rawPath = url.searchParams.get("path");
		if (!rawPath) {
			return textResponse(400, "Missing path parameter");
		}

		const resolvedPath = await resolveRealPath(rawPath);
		if (!resolvedPath || !isAllowedMediaPath(resolvedPath)) {
			console.warn(`[media-protocol] Blocked access to unapproved path: ${rawPath}`);
			return textResponse(403, "Forbidden");
		}

		const stat = await fs.stat(resolvedPath);
		if (!stat.isFile()) {
			return textResponse(404, "Not Found");
		}

		if (request.method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: {
					...CORS_HEADERS,
					"Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
					"Access-Control-Allow-Headers": "Range",
				},
			});
		}

		const fileSize = stat.size;
		const isHead = request.method === "HEAD";
		const baseHeaders = {
			...CORS_HEADERS,
			"Accept-Ranges": "bytes",
			"Content-Type": getMediaContentType(resolvedPath),
			"Cache-Control": "no-cache",
		};
		const rangeHeader = request.headers.get("range");

		if (!rangeHeader) {
			const hasBody = !isHead && fileSize > 0;
			return new Response(
				hasBody ? fileBody(resolvedPath, { start: 0, end: fileSize - 1 }) : null,
				{
					status: 200,
					headers: { ...baseHeaders, "Content-Length": String(fileSize) },
				},
			);
		}

		const byteRange = resolveHttpByteRange(rangeHeader, fileSize);
		if (!byteRange) {
			return new Response(null, {
				status: 416,
				headers: { ...CORS_HEADERS, "Content-Range": `bytes */${fileSize}` },
			});
		}

		const { start, end } = byteRange;
		return new Response(isHead ? null : fileBody(resolvedPath, byteRange), {
			status: 206,
			headers: {
				...baseHeaders,
				"Content-Range": `bytes ${start}-${end}/${fileSize}`,
				"Content-Length": String(end - start + 1),
			},
		});
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
			return textResponse(404, "Not Found");
		}

		console.error("[media-protocol] Error handling request:", error);
		return textResponse(500, "Internal Server Error");
	}
}

/** Must run before `app.whenReady()`; Chromium reads scheme privileges once at startup. */
export function registerMediaProtocolScheme(): void {
	protocol.registerSchemesAsPrivileged([MEDIA_PROTOCOL_SCHEME]);
}

/**
 * Every Framelo window uses the default session (no `partition`), so registering there covers
 * the editor, HUD, export and bench-export pages.
 */
export function registerMediaProtocolHandler(
	targetSession: Session = session.defaultSession,
): void {
	if (targetSession.protocol.isProtocolHandled(LOCAL_MEDIA_SCHEME)) {
		return;
	}
	targetSession.protocol.handle(LOCAL_MEDIA_SCHEME, handleMediaProtocolRequest);
}

export function buildMediaUrl(filePath: string): string {
	return buildLocalMediaUrl(path.resolve(filePath));
}
