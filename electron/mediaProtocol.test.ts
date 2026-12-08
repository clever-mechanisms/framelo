import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electronMock = vi.hoisted(() => ({
	registerSchemesAsPrivileged: vi.fn(),
	handle: vi.fn(),
	isProtocolHandled: vi.fn(() => false),
}));

let tempRoot: string;

beforeEach(async () => {
	tempRoot = await fs.realpath(
		await fs.mkdtemp(path.join(os.tmpdir(), "framelo-media-protocol-")),
	);
	const appDataPath = path.join(tempRoot, "AppData");
	const userDataPath = path.join(tempRoot, "UserData");
	const tempPath = path.join(tempRoot, "Temp");
	const appPath = path.join(tempRoot, "App");
	await Promise.all(
		[appDataPath, userDataPath, tempPath, appPath].map((dirPath) =>
			fs.mkdir(dirPath, { recursive: true }),
		),
	);

	vi.resetModules();
	electronMock.registerSchemesAsPrivileged.mockClear();
	electronMock.handle.mockClear();
	electronMock.isProtocolHandled.mockReset().mockReturnValue(false);
	vi.doMock("electron", () => ({
		app: {
			isPackaged: false,
			getAppPath: () => appPath,
			getPath: (name: string) => {
				if (name === "appData") return appDataPath;
				if (name === "userData") return userDataPath;
				if (name === "temp") return tempPath;
				return tempRoot;
			},
			setPath: () => undefined,
		},
		protocol: { registerSchemesAsPrivileged: electronMock.registerSchemesAsPrivileged },
		session: {
			defaultSession: {
				protocol: {
					handle: electronMock.handle,
					isProtocolHandled: electronMock.isProtocolHandled,
				},
			},
		},
	}));
});

afterEach(async () => {
	vi.resetModules();
	vi.doUnmock("electron");
	if (tempRoot) {
		await fs.rm(tempRoot, { recursive: true, force: true });
	}
});

async function writeMedia(name: string, content: string | Buffer) {
	const filePath = path.join(tempRoot, "Downloads", name);
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, content);
	return filePath;
}

async function approve(filePath: string) {
	const { approvedLocalReadPaths } = await import("./ipcCore/state");
	approvedLocalReadPaths.add(await fs.realpath(filePath));
}

async function request(url: string, init?: RequestInit) {
	const { handleMediaProtocolRequest } = await import("./mediaProtocol");
	return handleMediaProtocolRequest(new Request(url, init));
}

async function mediaUrl(filePath: string) {
	const { buildMediaUrl } = await import("./mediaProtocol");
	return buildMediaUrl(filePath);
}

describe("media path policy", () => {
	it("rejects existing media files outside the session directories until they are approved", async () => {
		const videoPath = await writeMedia("personal-video.mp4", "test-video");

		const { isAllowedMediaPath } = await import("./mediaProtocol");
		const { rememberApprovedLocalReadPath } = await import("./ipc/project/manager");

		expect(isAllowedMediaPath(videoPath)).toBe(false);

		await rememberApprovedLocalReadPath(videoPath);

		expect(isAllowedMediaPath(videoPath)).toBe(true);
	});

	it("rejects missing media files outside the allowed directories", async () => {
		const missingPath = path.join(tempRoot, "Downloads", "missing.mp4");
		const { isAllowedMediaPath } = await import("./mediaProtocol");

		expect(isAllowedMediaPath(missingPath)).toBe(false);
	});
});

describe("media protocol handler", () => {
	it("serves an approved file in full with media and CORS headers", async () => {
		const videoPath = await writeMedia("clip.mp4", "0123456789");
		await approve(videoPath);

		const response = await request(await mediaUrl(videoPath));

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("video/mp4");
		expect(response.headers.get("content-length")).toBe("10");
		expect(response.headers.get("accept-ranges")).toBe("bytes");
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(await response.text()).toBe("0123456789");
	});

	it("answers byte ranges with 206 and the exact slice", async () => {
		const videoPath = await writeMedia("clip.mp4", "0123456789");
		await approve(videoPath);
		const url = await mediaUrl(videoPath);

		const explicit = await request(url, { headers: { Range: "bytes=2-5" } });
		expect(explicit.status).toBe(206);
		expect(explicit.headers.get("content-range")).toBe("bytes 2-5/10");
		expect(explicit.headers.get("content-length")).toBe("4");
		expect(explicit.headers.get("accept-ranges")).toBe("bytes");
		expect(explicit.headers.get("access-control-expose-headers")).toContain("Content-Range");
		expect(await explicit.text()).toBe("2345");

		const openEnded = await request(url, { headers: { Range: "bytes=7-" } });
		expect(openEnded.status).toBe(206);
		expect(openEnded.headers.get("content-range")).toBe("bytes 7-9/10");
		expect(await openEnded.text()).toBe("789");

		const suffix = await request(url, { headers: { Range: "bytes=-3" } });
		expect(suffix.status).toBe(206);
		expect(suffix.headers.get("content-range")).toBe("bytes 7-9/10");
		expect(await suffix.text()).toBe("789");

		const clamped = await request(url, { headers: { Range: "bytes=8-999" } });
		expect(clamped.headers.get("content-range")).toBe("bytes 8-9/10");
		expect(await clamped.text()).toBe("89");
	});

	it("streams large ranges across several read chunks intact", async () => {
		const content = Buffer.alloc(3 * 1024 * 1024);
		for (let index = 0; index < content.length; index++) content[index] = index % 251;
		const videoPath = await writeMedia("large.mp4", content);
		await approve(videoPath);

		const start = 123_457;
		const end = 2_900_000;
		const response = await request(await mediaUrl(videoPath), {
			headers: { Range: `bytes=${start}-${end}` },
		});

		expect(response.status).toBe(206);
		const body = Buffer.from(await response.arrayBuffer());
		expect(body.equals(content.subarray(start, end + 1))).toBe(true);
	});

	it("returns 416 for unsatisfiable or malformed ranges", async () => {
		const videoPath = await writeMedia("clip.mp4", "0123456789");
		const emptyPath = await writeMedia("empty.mp4", "");
		await approve(videoPath);
		await approve(emptyPath);
		const url = await mediaUrl(videoPath);

		for (const range of ["bytes=10-", "bytes=5-2", "bytes=0-1,4-5", "items=0-1"]) {
			const response = await request(url, { headers: { Range: range } });
			expect(response.status, range).toBe(416);
			expect(response.headers.get("content-range")).toBe("bytes */10");
		}

		const empty = await request(await mediaUrl(emptyPath), { headers: { Range: "bytes=0-" } });
		expect(empty.status).toBe(416);
		expect(empty.headers.get("content-range")).toBe("bytes */0");
	});

	it("answers HEAD without a body and OPTIONS with a CORS preflight", async () => {
		const videoPath = await writeMedia("clip.mp4", "0123456789");
		await approve(videoPath);
		const url = await mediaUrl(videoPath);

		const head = await request(url, { method: "HEAD", headers: { Range: "bytes=0-3" } });
		expect(head.status).toBe(206);
		expect(head.headers.get("content-range")).toBe("bytes 0-3/10");
		expect(head.body).toBeNull();

		const options = await request(url, { method: "OPTIONS" });
		expect(options.status).toBe(204);
		expect(options.headers.get("access-control-allow-headers")).toBe("Range");
	});

	it("rejects methods other than GET, HEAD and OPTIONS", async () => {
		const videoPath = await writeMedia("clip.mp4", "0123456789");
		await approve(videoPath);
		const url = await mediaUrl(videoPath);

		for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
			const response = await request(url, { method, body: method === "DELETE" ? null : "x" });
			expect(response.status, method).toBe(405);
			expect(response.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
			expect(response.body, method).toBeNull();
		}
	});

	it("never streams past the announced length while a recording grows", async () => {
		const videoPath = await writeMedia("growing.mp4", "0123456789");
		await approve(videoPath);

		const response = await request(await mediaUrl(videoPath));
		// The read stream opens asynchronously, so this lands before the first read.
		fsSync.appendFileSync(videoPath, "ABCDEF");

		expect(response.headers.get("content-length")).toBe("10");
		expect(await response.text()).toBe("0123456789");
	});

	it("answers an empty file with an empty 200", async () => {
		const emptyPath = await writeMedia("empty.mp4", "");
		await approve(emptyPath);

		const response = await request(await mediaUrl(emptyPath));
		expect(response.status).toBe(200);
		expect(response.headers.get("content-length")).toBe("0");
		expect(await response.text()).toBe("");
	});

	it("labels sidecar and imported audio by extension", async () => {
		const cases: Array<[string, string]> = [
			["clip.webm", "video/webm"],
			["clip.mov", "video/quicktime"],
			["clip.mic.wav", "audio/wav"],
			["clip.system.m4a", "audio/mp4"],
			["track.mp3", "audio/mpeg"],
			["clip.bin", "application/octet-stream"],
		];
		for (const [name, contentType] of cases) {
			const filePath = await writeMedia(name, "data");
			await approve(filePath);
			const response = await request(await mediaUrl(filePath));
			expect(response.headers.get("content-type"), name).toBe(contentType);
			await response.body?.cancel();
		}
	});

	it("rejects unapproved, missing and symlinked-out paths with 403", async () => {
		const secretPath = await writeMedia("secret.mp4", "secret");
		const linkPath = path.join(tempRoot, "Downloads", "link.mp4");
		await fs.symlink(secretPath, linkPath);
		// Approving the link's own path must not expose the unapproved target.
		const { approvedLocalReadPaths } = await import("./ipcCore/state");
		approvedLocalReadPaths.add(linkPath);

		expect((await request(await mediaUrl(secretPath))).status).toBe(403);
		expect((await request(await mediaUrl(linkPath))).status).toBe(403);
		expect(
			(await request(await mediaUrl(path.join(tempRoot, "Downloads", "nope.mp4")))).status,
		).toBe(403);
		expect(
			(await request("framelo-media://local/video?path=..%2F..%2Fetc%2Fpasswd")).status,
		).toBe(403);
	});

	it("rejects malformed media URLs", async () => {
		const videoPath = await writeMedia("clip.mp4", "0123456789");
		await approve(videoPath);
		const encoded = encodeURIComponent(videoPath);

		expect((await request("framelo-media://local/video")).status).toBe(400);
		expect((await request(`framelo-media://local/other?path=${encoded}`)).status).toBe(404);
		expect((await request(`framelo-media://elsewhere/video?path=${encoded}`)).status).toBe(404);
	});

	it("returns 404 for approved directories", async () => {
		const dirPath = path.join(tempRoot, "Downloads", "folder.mp4");
		await fs.mkdir(dirPath, { recursive: true });
		await approve(dirPath);

		expect((await request(await mediaUrl(dirPath))).status).toBe(404);
	});
});

describe("media protocol registration", () => {
	it("registers a standard, secure, streaming, fetch- and CORS-enabled scheme", async () => {
		const { registerMediaProtocolScheme } = await import("./mediaProtocol");
		registerMediaProtocolScheme();

		expect(electronMock.registerSchemesAsPrivileged).toHaveBeenCalledWith([
			{
				scheme: "framelo-media",
				privileges: {
					standard: true,
					secure: true,
					stream: true,
					supportFetchAPI: true,
					corsEnabled: true,
				},
			},
		]);
	});

	it("installs the handler on the default session once", async () => {
		const { handleMediaProtocolRequest, registerMediaProtocolHandler } = await import(
			"./mediaProtocol"
		);
		registerMediaProtocolHandler();
		expect(electronMock.handle).toHaveBeenCalledWith(
			"framelo-media",
			handleMediaProtocolRequest,
		);

		electronMock.isProtocolHandled.mockReturnValue(true);
		registerMediaProtocolHandler();
		expect(electronMock.handle).toHaveBeenCalledTimes(1);
	});
});

describe("buildMediaUrl", () => {
	it("round-trips absolute paths with reserved characters", async () => {
		const { buildMediaUrl } = await import("./mediaProtocol");
		const { getLocalMediaServerPath } = await import("../src/lib/localMediaUrl");
		const filePath = "/Users/me/Movies/Mi vídeo #1 ?&=%.mp4";

		const url = buildMediaUrl(filePath);

		expect(url.startsWith("framelo-media://local/video?path=")).toBe(true);
		expect(getLocalMediaServerPath(url)).toBe(filePath);
	});

	it("resolves relative paths before encoding them", async () => {
		const { buildMediaUrl } = await import("./mediaProtocol");
		const { getLocalMediaServerPath } = await import("../src/lib/localMediaUrl");

		expect(getLocalMediaServerPath(buildMediaUrl("relative/clip.mp4"))).toBe(
			path.resolve("relative/clip.mp4"),
		);
	});
});

describe("resolveHttpByteRange", () => {
	it("rejects malformed and multi-range headers", async () => {
		const { resolveHttpByteRange } = await import("./mediaProtocol");

		expect(resolveHttpByteRange("bytes=0-1,2-3", 100)).toBeNull();
		expect(resolveHttpByteRange("bytes=0-1foo", 100)).toBeNull();
		expect(resolveHttpByteRange("bytes=-", 100)).toBeNull();
		expect(resolveHttpByteRange("bytes=-0", 100)).toBeNull();
	});

	it("clamps oversized explicit end offsets to EOF", async () => {
		const { resolveHttpByteRange } = await import("./mediaProtocol");

		expect(resolveHttpByteRange("bytes=0-9999999999", 3_221_225_472)).toEqual({
			start: 0,
			end: 3_221_225_471,
		});
	});

	it("rejects ranges that start beyond EOF", async () => {
		const { resolveHttpByteRange } = await import("./mediaProtocol");

		expect(resolveHttpByteRange("bytes=500-999", 500)).toBeNull();
	});

	it("preserves suffix range semantics", async () => {
		const { resolveHttpByteRange } = await import("./mediaProtocol");

		expect(resolveHttpByteRange("bytes=-500", 1_000)).toEqual({
			start: 500,
			end: 999,
		});
		expect(resolveHttpByteRange("bytes=-5000", 1_000)).toEqual({ start: 0, end: 999 });
	});
});
