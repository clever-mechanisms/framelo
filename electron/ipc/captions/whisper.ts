import { createHash } from "node:crypto";
import { createWriteStream, constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type Electron from "electron";
import { net, session } from "electron";
import type {
	WhisperModelDeleteTarget,
	WhisperModelId,
	WhisperModelsStatusResult,
	WhisperSmallModelDownloadState,
} from "../../../shared/ipc/types";
import {
	DEFAULT_WHISPER_MODEL_ID,
	WHISPER_LEGACY_SMALL_MODEL_PATH,
	WHISPER_MODEL_CATALOG,
	WHISPER_MODEL_DIR,
	type WhisperModelCatalogEntry,
} from "../../ipcCore/constants";
import * as ipc from "../../ipcCore/typedIpc";

type WhisperModelDownloadResult = {
	path?: string;
	alreadyDownloaded?: boolean;
	canceled?: boolean;
};

type ActiveModelDownload = {
	controller: AbortController;
	canceledByUser: boolean;
	result: Promise<WhisperModelDownloadResult>;
};

const activeModelDownloads = new Map<WhisperModelId, ActiveModelDownload>();

export function resolveWhisperModelSpec(modelId?: WhisperModelId): WhisperModelCatalogEntry {
	const targetId = modelId ?? DEFAULT_WHISPER_MODEL_ID;
	const match = WHISPER_MODEL_CATALOG.find((entry) => entry.id === targetId);
	if (!match) {
		throw new Error(`Unknown Whisper model: ${String(targetId)}`);
	}
	return match;
}

async function isReadableFile(filePath: string): Promise<boolean> {
	try {
		await fs.access(filePath, fsConstants.R_OK);
		return true;
	} catch {
		return false;
	}
}

export function sendWhisperModelDownloadProgress(
	webContents: Electron.WebContents | null | undefined,
	payload: WhisperSmallModelDownloadState,
) {
	if (!webContents || webContents.isDestroyed()) {
		return;
	}

	try {
		ipc.send(webContents, "whisper-small-model-download-progress", payload);
	} catch {
		// webContents may have been destroyed concurrently
	}
}

function selectPreferredAvailablePath(
	models: Array<{ id: WhisperModelId; exists: boolean; path: string }>,
	legacyExists: boolean,
): string | null {
	const byId = new Map(models.map((model) => [model.id, model]));
	for (const id of [
		DEFAULT_WHISPER_MODEL_ID,
		"large-v3-turbo-q8_0",
		"small-q5_1",
	] as WhisperModelId[]) {
		const candidate = byId.get(id);
		if (candidate?.exists) {
			return candidate.path;
		}
	}
	return legacyExists ? WHISPER_LEGACY_SMALL_MODEL_PATH : null;
}

export async function getWhisperModelsStatus(): Promise<WhisperModelsStatusResult> {
	const [models, legacyExists] = await Promise.all([
		Promise.all(
			WHISPER_MODEL_CATALOG.map(async (entry) => ({
				id: entry.id,
				tier: entry.tier,
				fileName: entry.fileName,
				sizeBytes: entry.sizeBytes,
				exists: await isReadableFile(entry.path),
				path: entry.path,
				...(entry.recommended ? { recommended: true } : {}),
			})),
		),
		isReadableFile(WHISPER_LEGACY_SMALL_MODEL_PATH),
	]);

	const preferredPath = selectPreferredAvailablePath(models, legacyExists);
	const defaultPath = resolveWhisperModelSpec(DEFAULT_WHISPER_MODEL_ID).path;
	return {
		success: true,
		exists: preferredPath !== null,
		path: preferredPath ?? defaultPath,
		defaultModelId: DEFAULT_WHISPER_MODEL_ID,
		models,
		legacySmallModel: legacyExists
			? { exists: true, path: WHISPER_LEGACY_SMALL_MODEL_PATH }
			: null,
	};
}

const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000;
const PROXY_ENV_KEYS = [
	"HTTPS_PROXY",
	"https_proxy",
	"HTTP_PROXY",
	"http_proxy",
	"ALL_PROXY",
	"all_proxy",
];

type ProxyCredentials = { username: string; password: string };

function firstNonEmpty(values: Array<string | undefined>) {
	return values.map((value) => value?.trim()).find(Boolean);
}

/**
 * Reads the proxy the user configured through the usual environment variables.
 * Chromium proxy rules cannot carry a username and password, so credentials in
 * the proxy URL are split off and used to answer the proxy's login challenge.
 */
export function getProxyFromEnv(
	env: NodeJS.ProcessEnv = process.env,
): { config: Electron.ProxyConfig; credentials: ProxyCredentials | null } | null {
	const proxy = firstNonEmpty(PROXY_ENV_KEYS.map((key) => env[key]));
	if (!proxy) {
		return null;
	}

	let proxyRules = proxy;
	let credentials: ProxyCredentials | null = null;
	if (proxy.includes("@")) {
		try {
			const proxyUrl = new URL(proxy.includes("://") ? proxy : `http://${proxy}`);
			if (proxyUrl.username) {
				credentials = {
					username: decodeURIComponent(proxyUrl.username),
					password: decodeURIComponent(proxyUrl.password),
				};
				proxyRules = `${proxyUrl.protocol}//${proxyUrl.host}`;
			}
		} catch {
			// Not a URL; pass it through unchanged and let Chromium reject it.
		}
	}

	const proxyBypassRules = firstNonEmpty([env.NO_PROXY, env.no_proxy]);
	return {
		config: proxyBypassRules ? { proxyRules, proxyBypassRules } : { proxyRules },
		credentials,
	};
}

// Electron's network stack follows the system proxy settings (unlike node:https).
// A proxy set through environment variables wins, as it does for curl and wget.
async function getDownloadSession(
	envProxy: ReturnType<typeof getProxyFromEnv>,
): Promise<Electron.Session> {
	if (!envProxy) {
		return session.defaultSession;
	}

	const downloadSession = session.fromPartition("framelo-downloads");
	await downloadSession.setProxy(envProxy.config);
	return downloadSession;
}

export async function downloadFileWithProgress(
	url: string,
	destinationPath: string,
	onProgress: (progress: number) => void,
	signal?: AbortSignal,
	expectedSha256?: string,
): Promise<void> {
	if (signal?.aborted) throw new Error("Download aborted");
	const envProxy = getProxyFromEnv();
	const downloadSession = await getDownloadSession(envProxy);
	const proxyCredentials = envProxy?.credentials ?? null;
	if (signal?.aborted) throw new Error("Download aborted");

	const actualSha256 = await new Promise<string>((resolve, reject) => {
		// net.request (unlike session.fetch) emits "login" for proxy auth challenges.
		const request = net.request({ url, session: downloadSession });
		let response: Readable | null = null;
		let idleTimer: NodeJS.Timeout | undefined;
		let settled = false;

		const finish = (error?: Error, digest?: string) => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(idleTimer);
			signal?.removeEventListener("abort", onAbort);
			if (error) {
				request.abort();
				response?.destroy();
				reject(error);
			} else {
				resolve(digest ?? "");
			}
		};
		const onAbort = () => finish(new Error("Download aborted"));
		const resetIdleTimer = () => {
			clearTimeout(idleTimer);
			idleTimer = setTimeout(
				() => finish(new Error("Whisper model download timed out.")),
				DOWNLOAD_IDLE_TIMEOUT_MS,
			);
		};

		let sentProxyCredentials = false;
		request.on("login", (authInfo, callback) => {
			// Answer once: a repeated challenge means the credentials were rejected.
			if (authInfo.isProxy && proxyCredentials && !sentProxyCredentials) {
				sentProxyCredentials = true;
				callback(proxyCredentials.username, proxyCredentials.password);
			} else {
				callback();
			}
		});
		request.on("error", (error) => finish(error));
		request.on("response", (incoming) => {
			if (settled) {
				(incoming as unknown as Readable).destroy();
				return;
			}
			if (incoming.statusCode < 200 || incoming.statusCode >= 300) {
				finish(
					new Error(`Whisper model download failed with status ${incoming.statusCode}.`),
				);
				return;
			}

			// IncomingMessage is a Readable at runtime but is typed as an EventEmitter.
			response = incoming as unknown as Readable;
			const totalBytes = Number.parseInt(
				String(incoming.headers["content-length"] ?? "0"),
				10,
			);
			const hash = expectedSha256 ? createHash("sha256") : null;
			let downloadedBytes = 0;
			let lastProgress = -1;

			pipeline(
				response,
				async function* (chunks: AsyncIterable<Buffer>) {
					for await (const chunk of chunks) {
						resetIdleTimer();
						hash?.update(chunk);
						downloadedBytes += chunk.length;
						if (Number.isFinite(totalBytes) && totalBytes > 0) {
							const progress = Math.min(
								100,
								Math.round((downloadedBytes / totalBytes) * 100),
							);
							if (progress !== lastProgress) {
								lastProgress = progress;
								onProgress(progress);
							}
						}
						yield chunk;
					}
				},
				createWriteStream(destinationPath),
			).then(
				() => {
					if (lastProgress !== 100) {
						onProgress(100);
					}
					finish(undefined, hash ? hash.digest("hex") : "");
				},
				(error: Error) => finish(error),
			);
		});

		signal?.addEventListener("abort", onAbort, { once: true });
		if (signal?.aborted) {
			onAbort();
			return;
		}
		resetIdleTimer();
		request.end();
	});

	if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
		await fs.rm(destinationPath, { force: true }).catch(() => undefined);
		throw new Error("Whisper model download failed SHA-256 integrity verification.");
	}
}

export function cancelWhisperModelDownload(modelId?: WhisperModelId): boolean {
	if (modelId) {
		const active = activeModelDownloads.get(modelId);
		if (!active) return false;
		active.canceledByUser = true;
		active.controller.abort();
		return true;
	}

	let canceledAny = false;
	for (const active of activeModelDownloads.values()) {
		active.canceledByUser = true;
		active.controller.abort();
		canceledAny = true;
	}
	return canceledAny;
}

/** A second request for a model already downloading joins that download instead of racing it. */
export async function downloadWhisperModel(
	webContents: Electron.WebContents,
	modelId: WhisperModelId = DEFAULT_WHISPER_MODEL_ID,
): Promise<WhisperModelDownloadResult> {
	const spec = resolveWhisperModelSpec(modelId);
	const inFlight = activeModelDownloads.get(spec.id);
	if (inFlight) return inFlight.result;

	const downloadState = {
		controller: new AbortController(),
		canceledByUser: false,
	} as ActiveModelDownload;
	downloadState.result = runWhisperModelDownload(webContents, spec, downloadState).finally(() => {
		if (activeModelDownloads.get(spec.id) === downloadState) {
			activeModelDownloads.delete(spec.id);
		}
	});
	activeModelDownloads.set(spec.id, downloadState);
	return downloadState.result;
}

async function runWhisperModelDownload(
	webContents: Electron.WebContents,
	spec: WhisperModelCatalogEntry,
	downloadState: ActiveModelDownload,
): Promise<WhisperModelDownloadResult> {
	if (await isReadableFile(spec.path)) {
		sendWhisperModelDownloadProgress(webContents, {
			modelId: spec.id,
			status: "downloaded",
			progress: 100,
			path: spec.path,
		});
		return { path: spec.path, alreadyDownloaded: true };
	}

	await fs.mkdir(WHISPER_MODEL_DIR, { recursive: true });
	const tempPath = `${spec.path}.download`;

	if (webContents.isDestroyed()) {
		throw new Error("Window was closed before Whisper model download could start.");
	}

	const handleDestroyed = () => {
		downloadState.controller.abort();
	};
	webContents.once("destroyed", handleDestroyed);

	sendWhisperModelDownloadProgress(webContents, {
		modelId: spec.id,
		status: "downloading",
		progress: 0,
		path: null,
	});

	try {
		await fs.rm(tempPath, { force: true });
		await downloadFileWithProgress(
			spec.url,
			tempPath,
			(progress) => {
				sendWhisperModelDownloadProgress(webContents, {
					modelId: spec.id,
					status: "downloading",
					progress,
					path: null,
				});
			},
			downloadState.controller.signal,
			spec.sha256,
		);
		await fs.rename(tempPath, spec.path);
		sendWhisperModelDownloadProgress(webContents, {
			modelId: spec.id,
			status: "downloaded",
			progress: 100,
			path: spec.path,
		});
		return { path: spec.path };
	} catch (error) {
		await fs.rm(tempPath, { force: true }).catch(() => undefined);
		if (downloadState.canceledByUser) {
			sendWhisperModelDownloadProgress(webContents, {
				modelId: spec.id,
				status: "idle",
				progress: 0,
				path: null,
			});
			return { canceled: true };
		}
		sendWhisperModelDownloadProgress(webContents, {
			modelId: spec.id,
			status: "error",
			progress: 0,
			path: null,
			error: String(error),
		});
		throw error;
	} finally {
		if (!webContents.isDestroyed()) {
			webContents.removeListener("destroyed", handleDestroyed);
		}
	}
}

export async function deleteWhisperModel(target: WhisperModelDeleteTarget): Promise<void> {
	const modelPath =
		target === "legacy-small"
			? WHISPER_LEGACY_SMALL_MODEL_PATH
			: resolveWhisperModelSpec(target).path;
	await fs.rm(modelPath, { force: true });
}
