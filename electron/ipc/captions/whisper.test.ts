import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type Electron from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeResponse = { status: number; chunks: string[] };
type FakeLogin = { isProxy: boolean; callback: ReturnType<typeof vi.fn>; times?: number };

const electronMocks = vi.hoisted(() => {
	const state: { response: FakeResponse; login: FakeLogin | null } = {
		response: { status: 200, chunks: [] },
		login: null,
	};
	const defaultSession = { name: "default" };
	const setProxy = vi.fn(async () => undefined);
	const proxySession = { name: "proxy", setProxy };
	const fromPartition = vi.fn(() => proxySession);
	const request = vi.fn();
	return { state, defaultSession, proxySession, setProxy, fromPartition, request };
});

const catalogPaths = await vi.hoisted(async () => {
	const { createHash: hash } = await import("node:crypto");
	const nodeOs = await import("node:os");
	const nodePath = await import("node:path");
	const dir = nodePath.join(nodeOs.tmpdir(), `framelo-whisper-catalog-test-${process.pid}`);
	return {
		dir,
		legacyPath: nodePath.join(dir, "ggml-small.bin"),
		fastPath: nodePath.join(dir, "ggml-small-q5_1.bin"),
		recommendedPath: nodePath.join(dir, "ggml-large-v3-turbo-q5_0.bin"),
		bestPath: nodePath.join(dir, "ggml-large-v3-turbo-q8_0.bin"),
		sampleSha256: hash("sha256").update("verified-model-bytes").digest("hex"),
	};
});

const SAMPLE_SHA256 = catalogPaths.sampleSha256;

vi.mock("electron", () => ({
	net: { request: electronMocks.request },
	session: {
		defaultSession: electronMocks.defaultSession,
		fromPartition: electronMocks.fromPartition,
	},
}));
vi.mock("../../ipcCore/constants", () => ({
	WHISPER_MODEL_DIR: catalogPaths.dir,
	WHISPER_LEGACY_SMALL_MODEL_PATH: catalogPaths.legacyPath,
	DEFAULT_WHISPER_MODEL_ID: "large-v3-turbo-q5_0",
	WHISPER_MODEL_CATALOG: [
		{
			id: "small-q5_1",
			tier: "fast",
			fileName: "ggml-small-q5_1.bin",
			sizeBytes: 190_085_487,
			sha256: catalogPaths.sampleSha256,
			url: "https://example.com/ggml-small-q5_1.bin",
			path: catalogPaths.fastPath,
		},
		{
			id: "large-v3-turbo-q5_0",
			tier: "recommended",
			fileName: "ggml-large-v3-turbo-q5_0.bin",
			sizeBytes: 574_041_195,
			sha256: catalogPaths.sampleSha256,
			url: "https://example.com/ggml-large-v3-turbo-q5_0.bin",
			path: catalogPaths.recommendedPath,
			recommended: true,
		},
		{
			id: "large-v3-turbo-q8_0",
			tier: "best",
			fileName: "ggml-large-v3-turbo-q8_0.bin",
			sizeBytes: 874_188_075,
			sha256: catalogPaths.sampleSha256,
			url: "https://example.com/ggml-large-v3-turbo-q8_0.bin",
			path: catalogPaths.bestPath,
		},
	],
}));

import {
	cancelWhisperModelDownload,
	deleteWhisperModel,
	downloadFileWithProgress,
	downloadWhisperModel,
	getProxyFromEnv,
	getWhisperModelsStatus,
	resolveWhisperModelSpec,
	sendWhisperModelDownloadProgress,
} from "./whisper";

const PROXY_ENV_KEYS = [
	"HTTPS_PROXY",
	"https_proxy",
	"HTTP_PROXY",
	"http_proxy",
	"ALL_PROXY",
	"all_proxy",
	"NO_PROXY",
	"no_proxy",
];

// Mimics Electron's ClientRequest: optionally asks for credentials, then responds.
function createFakeRequest() {
	const request = Object.assign(new EventEmitter(), {
		abort: vi.fn(),
		end: vi.fn(() => {
			setImmediate(() => {
				const { login, response } = electronMocks.state;
				for (let attempt = 0; login && attempt < (login.times ?? 1); attempt++) {
					request.emit("login", { isProxy: login.isProxy }, login.callback);
				}
				const totalBytes = response.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
				const incoming = Object.assign(
					Readable.from(response.chunks.map((c) => Buffer.from(c))),
					{
						statusCode: response.status,
						headers: { "content-length": String(totalBytes) },
					},
				);
				request.emit("response", incoming);
			});
		}),
	});
	return request;
}

describe("getProxyFromEnv", () => {
	it("returns null when no proxy is configured", () => {
		expect(getProxyFromEnv({})).toBeNull();
		expect(getProxyFromEnv({ HTTPS_PROXY: "  " })).toBeNull();
	});

	it("prefers HTTPS_PROXY and accepts lowercase variables", () => {
		expect(
			getProxyFromEnv({
				HTTP_PROXY: "http://http-proxy:3128",
				HTTPS_PROXY: "http://https-proxy:3128",
			}),
		).toEqual({ config: { proxyRules: "http://https-proxy:3128" }, credentials: null });
		expect(getProxyFromEnv({ http_proxy: "http://127.0.0.1:7890" })?.config).toEqual({
			proxyRules: "http://127.0.0.1:7890",
		});
	});

	it("passes NO_PROXY through as bypass rules, skipping empty values", () => {
		expect(
			getProxyFromEnv({ ALL_PROXY: "socks5://127.0.0.1:1080", NO_PROXY: "localhost,.lan" })
				?.config,
		).toEqual({ proxyRules: "socks5://127.0.0.1:1080", proxyBypassRules: "localhost,.lan" });
		expect(
			getProxyFromEnv({
				HTTPS_PROXY: "http://proxy:3128",
				NO_PROXY: "",
				no_proxy: "localhost",
			})?.config,
		).toEqual({ proxyRules: "http://proxy:3128", proxyBypassRules: "localhost" });
	});

	it("moves credentials out of the proxy URL", () => {
		expect(getProxyFromEnv({ HTTPS_PROXY: "http://us%40er:p%3Ass@proxy.local:3128" })).toEqual({
			config: { proxyRules: "http://proxy.local:3128" },
			credentials: { username: "us@er", password: "p:ss" },
		});
	});
});

describe("downloadFileWithProgress", () => {
	let tempRoot: string;
	let savedEnv: Record<string, string | undefined>;

	beforeEach(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-whisper-download-"));
		savedEnv = Object.fromEntries(PROXY_ENV_KEYS.map((key) => [key, process.env[key]]));
		for (const key of PROXY_ENV_KEYS) {
			delete process.env[key];
		}
		vi.clearAllMocks();
		electronMocks.state.login = null;
		electronMocks.request.mockImplementation(() => createFakeRequest());
	});

	afterEach(async () => {
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
		await fs.rm(tempRoot, { recursive: true, force: true });
	});

	it("rejects an already-aborted download without opening a request", async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			downloadFileWithProgress(
				"https://example.com/model",
				path.join(tempRoot, "model.bin"),
				() => {},
				controller.signal,
			),
		).rejects.toThrow("Download aborted");
		expect(electronMocks.request).not.toHaveBeenCalled();
	});

	it("aborts the request and ignores a response arriving after cancellation", async () => {
		const controller = new AbortController();
		const request = Object.assign(new EventEmitter(), {
			abort: vi.fn(),
			end: vi.fn(() => queueMicrotask(() => controller.abort())),
		});
		electronMocks.request.mockReturnValueOnce(request);
		const destination = path.join(tempRoot, "model.bin");
		await expect(
			downloadFileWithProgress(
				"https://example.com/model",
				destination,
				() => {},
				controller.signal,
			),
		).rejects.toThrow("Download aborted");
		expect(request.abort).toHaveBeenCalledOnce();
		const lateResponse = Object.assign(Readable.from([Buffer.from("late")]), {
			statusCode: 200,
			headers: {},
		});
		request.emit("response", lateResponse);
		expect(lateResponse.destroyed).toBe(true);
		await expect(fs.access(destination)).rejects.toThrow();
	});

	it("removes the cancellation listener after successful completion", async () => {
		const controller = new AbortController();
		const remove = vi.spyOn(controller.signal, "removeEventListener");
		electronMocks.state.response = { status: 200, chunks: ["model"] };
		await downloadFileWithProgress(
			"https://example.com/model",
			path.join(tempRoot, "model.bin"),
			() => {},
			controller.signal,
		);
		expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
		controller.abort();
		expect(electronMocks.request.mock.results[0].value.abort).not.toHaveBeenCalled();
	});

	it("downloads through Electron's default session so system proxy settings apply", async () => {
		electronMocks.state.response = { status: 200, chunks: ["ab", "cd", "ef", "gh"] };
		const destinationPath = path.join(tempRoot, "model.bin");
		const progress: number[] = [];

		await downloadFileWithProgress("https://example.com/model", destinationPath, (value) =>
			progress.push(value),
		);

		expect(electronMocks.request).toHaveBeenCalledWith({
			url: "https://example.com/model",
			session: electronMocks.defaultSession,
		});
		expect(electronMocks.fromPartition).not.toHaveBeenCalled();
		await expect(fs.readFile(destinationPath, "utf8")).resolves.toBe("abcdefgh");
		// Streams may merge chunks, so only check the progress contract.
		expect(progress.at(-1)).toBe(100);
		expect(progress).toEqual([...progress].sort((a, b) => a - b));
		expect(new Set(progress).size).toBe(progress.length);
	});

	it("verifies SHA-256 and removes the downloaded file on checksum mismatch", async () => {
		electronMocks.state.response = { status: 200, chunks: ["verified-", "model-bytes"] };
		const validPath = path.join(tempRoot, "valid.bin");
		await downloadFileWithProgress(
			"https://example.com/model",
			validPath,
			() => undefined,
			undefined,
			SAMPLE_SHA256,
		);
		await expect(fs.readFile(validPath, "utf8")).resolves.toBe("verified-model-bytes");

		electronMocks.state.response = { status: 200, chunks: ["corrupted-bytes"] };
		const badPath = path.join(tempRoot, "corrupt.bin");
		await expect(
			downloadFileWithProgress(
				"https://example.com/model",
				badPath,
				() => undefined,
				undefined,
				SAMPLE_SHA256,
			),
		).rejects.toThrow("SHA-256");
		await expect(fs.access(badPath)).rejects.toThrow();
	});

	it("uses the proxy from the environment and answers its login with the URL credentials", async () => {
		process.env.HTTPS_PROXY = "http://user:secret@127.0.0.1:8899";
		electronMocks.state.response = { status: 200, chunks: ["model"] };
		electronMocks.state.login = { isProxy: true, callback: vi.fn() };
		const destinationPath = path.join(tempRoot, "model.bin");

		await downloadFileWithProgress(
			"https://example.com/model",
			destinationPath,
			() => undefined,
		);

		expect(electronMocks.setProxy).toHaveBeenCalledWith({
			proxyRules: "http://127.0.0.1:8899",
		});
		expect(electronMocks.request).toHaveBeenCalledWith({
			url: "https://example.com/model",
			session: electronMocks.proxySession,
		});
		expect(electronMocks.state.login.callback).toHaveBeenCalledWith("user", "secret");
		await expect(fs.readFile(destinationPath, "utf8")).resolves.toBe("model");
	});

	it("sends proxy credentials only once, so rejected credentials cannot loop", async () => {
		process.env.HTTPS_PROXY = "http://user:wrong@127.0.0.1:8899";
		electronMocks.state.response = { status: 407, chunks: [] };
		electronMocks.state.login = { isProxy: true, callback: vi.fn(), times: 2 };

		await expect(
			downloadFileWithProgress(
				"https://example.com/model",
				path.join(tempRoot, "model.bin"),
				() => undefined,
			),
		).rejects.toThrow("Whisper model download failed with status 407.");
		expect(electronMocks.state.login.callback.mock.calls).toEqual([["user", "wrong"], []]);
	});

	it("does not send proxy credentials to a server login", async () => {
		process.env.HTTPS_PROXY = "http://user:secret@127.0.0.1:8899";
		electronMocks.state.response = { status: 200, chunks: ["model"] };
		electronMocks.state.login = { isProxy: false, callback: vi.fn() };

		await downloadFileWithProgress(
			"https://example.com/model",
			path.join(tempRoot, "model.bin"),
			() => undefined,
		);

		expect(electronMocks.state.login.callback).toHaveBeenCalledWith();
	});

	it("rejects when the server does not return the file", async () => {
		electronMocks.state.response = { status: 404, chunks: ["Not Found"] };

		await expect(
			downloadFileWithProgress(
				"https://example.com/model",
				path.join(tempRoot, "model.bin"),
				() => undefined,
			),
		).rejects.toThrow("Whisper model download failed with status 404.");
	});
});

describe("3-tier Whisper model management", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		electronMocks.state.login = null;
		electronMocks.request.mockImplementation(() => createFakeRequest());
		await fs.rm(catalogPaths.dir, { recursive: true, force: true });
		await fs.mkdir(catalogPaths.dir, { recursive: true });
	});

	afterEach(async () => {
		await fs.rm(catalogPaths.dir, { recursive: true, force: true });
	});

	it("defaults to large-v3-turbo-q5_0 and rejects unknown model ids", () => {
		expect(resolveWhisperModelSpec().id).toBe("large-v3-turbo-q5_0");
		expect(resolveWhisperModelSpec("small-q5_1").tier).toBe("fast");
		expect(resolveWhisperModelSpec("large-v3-turbo-q8_0").tier).toBe("best");
		expect(() => resolveWhisperModelSpec("unknown" as never)).toThrow("Unknown Whisper model");
	});

	it("grandfathers legacy ggml-small.bin and prefers downloaded catalog models when present", async () => {
		await fs.writeFile(catalogPaths.legacyPath, "legacy");
		const legacyStatus = await getWhisperModelsStatus();
		expect(legacyStatus.exists).toBe(true);
		expect(legacyStatus.path).toBe(catalogPaths.legacyPath);
		expect(legacyStatus.legacySmallModel).toEqual({
			exists: true,
			path: catalogPaths.legacyPath,
		});

		await fs.writeFile(catalogPaths.recommendedPath, "turbo");
		const upgradedStatus = await getWhisperModelsStatus();
		expect(upgradedStatus.path).toBe(catalogPaths.recommendedPath);
		expect(upgradedStatus.models?.find((m) => m.id === "large-v3-turbo-q5_0")?.exists).toBe(
			true,
		);

		await deleteWhisperModel("legacy-small");
		const afterLegacyDelete = await getWhisperModelsStatus();
		expect(afterLegacyDelete.legacySmallModel).toBeNull();
		expect(afterLegacyDelete.exists).toBe(true);
	});

	it("downloads, verifies SHA-256, and supports user cancellation cleanly", async () => {
		const sendMock = vi.fn();
		const webContents = Object.assign(new EventEmitter(), {
			isDestroyed: () => false,
			send: sendMock,
		}) as unknown as Electron.WebContents;

		electronMocks.state.response = { status: 200, chunks: ["verified-model-bytes"] };
		const result = await downloadWhisperModel(webContents, "small-q5_1");
		expect(result).toEqual({ path: catalogPaths.fastPath });
		await expect(fs.readFile(catalogPaths.fastPath, "utf8")).resolves.toBe(
			"verified-model-bytes",
		);

		// Cancel an in-flight download of another tier
		const hangingRequest = Object.assign(new EventEmitter(), {
			abort: vi.fn(),
			end: vi.fn(() => {
				queueMicrotask(() => {
					expect(cancelWhisperModelDownload("large-v3-turbo-q8_0")).toBe(true);
				});
			}),
		});
		electronMocks.request.mockReturnValueOnce(hangingRequest);
		const canceledResult = await downloadWhisperModel(webContents, "large-v3-turbo-q8_0");
		expect(canceledResult).toEqual({ canceled: true });
		expect(sendMock).toHaveBeenLastCalledWith("whisper-small-model-download-progress", {
			modelId: "large-v3-turbo-q8_0",
			status: "idle",
			progress: 0,
			path: null,
		});
	});
	it("joins a second request for a model that is already downloading", async () => {
		const webContents = Object.assign(new EventEmitter(), {
			isDestroyed: () => false,
			send: vi.fn(),
		}) as unknown as Electron.WebContents;
		electronMocks.state.response = { status: 200, chunks: ["verified-model-bytes"] };

		const first = downloadWhisperModel(webContents, "small-q5_1");
		const second = downloadWhisperModel(webContents, "small-q5_1");

		await expect(Promise.all([first, second])).resolves.toEqual([
			{ path: catalogPaths.fastPath },
			{ path: catalogPaths.fastPath },
		]);
		expect(electronMocks.request).toHaveBeenCalledTimes(1);
		await expect(fs.readFile(catalogPaths.fastPath, "utf8")).resolves.toBe(
			"verified-model-bytes",
		);
	});

	it("honours a cancel sent before the download reaches the network", async () => {
		const webContents = Object.assign(new EventEmitter(), {
			isDestroyed: () => false,
			send: vi.fn(),
		}) as unknown as Electron.WebContents;

		const download = downloadWhisperModel(webContents, "small-q5_1");
		expect(cancelWhisperModelDownload("small-q5_1")).toBe(true);

		await expect(download).resolves.toEqual({ canceled: true });
		expect(electronMocks.request).not.toHaveBeenCalled();
		await expect(fs.access(catalogPaths.fastPath)).rejects.toThrow();
	});
});

describe("sendWhisperModelDownloadProgress", () => {
	it("no-ops safely when webContents is null or undefined", () => {
		expect(() =>
			sendWhisperModelDownloadProgress(null, {
				status: "downloading",
				progress: 50,
			}),
		).not.toThrow();

		expect(() =>
			sendWhisperModelDownloadProgress(undefined, {
				status: "downloading",
				progress: 50,
			}),
		).not.toThrow();
	});

	it("no-ops safely when webContents is destroyed", () => {
		const sendMock = vi.fn();
		const mockWebContents = {
			isDestroyed: () => true,
			send: sendMock,
		} as unknown as Electron.WebContents;

		expect(() =>
			sendWhisperModelDownloadProgress(mockWebContents, {
				status: "downloading",
				progress: 50,
			}),
		).not.toThrow();

		expect(sendMock).not.toHaveBeenCalled();
	});

	it("safely catches error if webContents is destroyed during send", () => {
		const mockWebContents = {
			isDestroyed: () => false,
			send: vi.fn(() => {
				throw new Error("Object has been destroyed");
			}),
		} as unknown as Electron.WebContents;

		expect(() =>
			sendWhisperModelDownloadProgress(mockWebContents, {
				status: "downloading",
				progress: 50,
			}),
		).not.toThrow();
	});

	it("sends IPC progress when webContents is alive", () => {
		const sendMock = vi.fn();
		const mockWebContents = {
			isDestroyed: () => false,
			send: sendMock,
		} as unknown as Electron.WebContents;

		sendWhisperModelDownloadProgress(mockWebContents, {
			status: "downloading",
			progress: 75,
			path: null,
		});

		expect(sendMock).toHaveBeenCalledWith("whisper-small-model-download-progress", {
			status: "downloading",
			progress: 75,
			path: null,
		});
	});
});
