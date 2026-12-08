import fs from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";

const MIME_TYPES: Record<string, string> = {
	".css": "text/css; charset=utf-8",
	".gif": "image/gif",
	".html": "text/html; charset=utf-8",
	".ico": "image/x-icon",
	".js": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".mjs": "text/javascript; charset=utf-8",
	".png": "image/png",
	".svg": "image/svg+xml",
	".txt": "text/plain; charset=utf-8",
	".wasm": "application/wasm",
	".webp": "image/webp",
	".woff": "font/woff",
	".woff2": "font/woff2",
};

let packagedRendererBaseUrl: string | null = null;
let packagedRendererServerStartPromise: Promise<string> | null = null;
let packagedRendererServer: Server | null = null;

function getContentType(filePath: string): string {
	return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

const MIN_FINGERPRINT_LENGTH = 8;

function isFingerprintChar(char: string): boolean {
	return (
		(char >= "a" && char <= "z") ||
		(char >= "A" && char <= "Z") ||
		(char >= "0" && char <= "9") ||
		char === "_" ||
		char === "-"
	);
}

/**
 * True for Vite's `name-<hash>.ext` asset names: a `-` followed by at least
 * eight of [A-Za-z0-9_-] right before the last dot, and a non-empty extension.
 * One backwards scan, so it stays linear on any name.
 */
export function isFingerprintedAssetName(fileName: string): boolean {
	const extensionDot = fileName.lastIndexOf(".");
	if (extensionDot === -1 || extensionDot === fileName.length - 1) {
		return false;
	}
	let runStart = extensionDot;
	while (runStart > 0 && isFingerprintChar(fileName[runStart - 1])) {
		runStart -= 1;
	}
	// The earliest `-` in the run leaves the longest fingerprint after it.
	const hyphen = fileName.indexOf("-", runStart);
	return hyphen !== -1 && extensionDot - hyphen - 1 >= MIN_FINGERPRINT_LENGTH;
}

function getCacheControl(filePath: string): string {
	// Vite fingerprints production assets, so they can be reused across the HUD,
	// picker, toast, and editor windows without revalidation. Keep index.html
	// uncached because it points at the current fingerprinted files.
	return isFingerprintedAssetName(path.basename(filePath))
		? "public, max-age=31536000, immutable"
		: "no-cache";
}

function resolveRequestedFilePath(rootDir: string, requestPathname: string): string | null {
	const trimmedPathname = requestPathname === "/" ? "/index.html" : requestPathname;

	// URL paths always use forward slashes, so normalize them with POSIX rules.
	const normalizedPosix = path.posix.normalize(decodeURIComponent(trimmedPathname));
	const relativePath = normalizedPosix.replace(/^\/+/, "");

	if (!relativePath) {
		return null;
	}

	const resolvedRootDir = path.resolve(rootDir);
	const resolvedFilePath = path.resolve(resolvedRootDir, relativePath);

	if (
		resolvedFilePath !== resolvedRootDir &&
		!resolvedFilePath.startsWith(`${resolvedRootDir}${path.sep}`)
	) {
		return null;
	}

	return resolvedFilePath;
}

async function servePackagedRendererRequest(
	rootDir: string,
	request: IncomingMessage,
	response: ServerResponse,
): Promise<void> {
	try {
		const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
		const resolvedFilePath = resolveRequestedFilePath(rootDir, requestUrl.pathname);

		if (!resolvedFilePath) {
			response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
			response.end("Forbidden");
			return;
		}

		const filePath = resolvedFilePath;
		const fileContents = await fs.readFile(filePath);

		response.writeHead(200, {
			"Cache-Control": getCacheControl(filePath),
			"Content-Type": getContentType(filePath),
		});

		if (request.method === "HEAD") {
			response.end();
			return;
		}

		response.end(fileContents);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
			response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
			response.end("Not Found");
			return;
		}

		response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
		response.end("Internal Server Error");
	}
}

export function getPackagedRendererBaseUrl(): string | null {
	return packagedRendererBaseUrl;
}

const STABLE_RENDERER_PORT = 43823;

export async function ensurePackagedRendererServer(rootDir: string): Promise<string> {
	if (packagedRendererBaseUrl) {
		return packagedRendererBaseUrl;
	}

	if (packagedRendererServerStartPromise) {
		return packagedRendererServerStartPromise;
	}

	packagedRendererServerStartPromise = new Promise((resolve, reject) => {
		const server = createServer((request, response) => {
			void servePackagedRendererRequest(rootDir, request, response);
		});

		// localStorage is scoped to the origin, so a random port per launch silently drops
		// everything the renderer keeps there (folders, names, fonts, presets...). Prefer a
		// fixed port and only fall back to a random one if it is taken.
		let triedStablePort = false;
		server.on("error", (error: NodeJS.ErrnoException) => {
			if (triedStablePort && error.code === "EADDRINUSE") {
				triedStablePort = false;
				server.listen(0, "127.0.0.1");
				return;
			}
			reject(error);
		});

		server.once("listening", () => {
			const address = server.address();
			if (!address || typeof address === "string") {
				server.close();
				reject(new Error("Renderer server did not expose a TCP address"));
				return;
			}

			packagedRendererServer = server;
			packagedRendererBaseUrl = `http://127.0.0.1:${address.port}`;
			resolve(packagedRendererBaseUrl);
		});
		triedStablePort = true;
		server.listen(STABLE_RENDERER_PORT, "127.0.0.1");
	});

	try {
		return await packagedRendererServerStartPromise;
	} finally {
		packagedRendererServerStartPromise = null;
	}
}

export async function closePackagedRendererServer(): Promise<void> {
	// Let a pending start finish first, otherwise it would store a server nobody closes.
	await packagedRendererServerStartPromise?.catch(() => undefined);
	const server = packagedRendererServer;
	packagedRendererServer = null;
	packagedRendererBaseUrl = null;
	if (server) {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}
