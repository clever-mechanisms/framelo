import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
	buildVoiceCleanupFilterGraph,
	FrameEnergyMeter,
	findNoiseProfileWindow,
	getVoiceCleanupFingerprint,
	getVoiceCleanupOutputExtension,
	getVoiceCleanupTrackSuffix,
	type MicNoiseRemovalLevel,
	VOICE_CLEANUP_FRAME_SAMPLES,
	VOICE_CLEANUP_REDUCTION_DB,
	VOICE_CLEANUP_REQUIRED_FILTERS,
	VOICE_CLEANUP_SAMPLE_RATE,
	type VoiceCleanupResult,
} from "../../../src/lib/voiceCleanup";

export type VoiceCleanupSupport =
	| { supported: true; latencySamples: number }
	| { supported: false; reason: string };

const PROBE_IMPULSE_SAMPLE = 4_800;
const PROBE_TIMEOUT_MS = 15_000;
const MAX_CACHE_ENTRIES = 24;
const MAX_CACHE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const STALE_PARTIAL_AGE_MS = 24 * 60 * 60 * 1000;

const supportByBinary = new Map<string, Promise<VoiceCleanupSupport>>();

class VoiceCleanupAbortedError extends Error {
	constructor() {
		super("Voice cleanup was cancelled");
		this.name = "AbortError";
	}
}

export function isVoiceCleanupAbort(error: unknown): boolean {
	return error instanceof VoiceCleanupAbortedError;
}

function runFfmpeg(
	ffmpegPath: string,
	args: string[],
	options: {
		onStdout?: (data: Buffer) => void;
		onStderr?: (text: string) => void;
		signal?: AbortSignal;
		timeoutMs?: number;
	} = {},
): Promise<void> {
	return new Promise((resolve, reject) => {
		if (options.signal?.aborted) {
			reject(new VoiceCleanupAbortedError());
			return;
		}
		const child = spawn(ffmpegPath, args, {
			stdio: ["ignore", options.onStdout ? "pipe" : "ignore", "pipe"],
		});
		let stderrTail = "";
		let settled = false;
		const finish = (error: Error | null) => {
			if (settled) return;
			settled = true;
			if (timer) clearTimeout(timer);
			options.signal?.removeEventListener("abort", onAbort);
			if (error) reject(error);
			else resolve();
		};
		const onAbort = () => {
			child.kill("SIGKILL");
			finish(new VoiceCleanupAbortedError());
		};
		options.signal?.addEventListener("abort", onAbort, { once: true });
		const timer = options.timeoutMs
			? setTimeout(() => {
					child.kill("SIGKILL");
					finish(new Error("FFmpeg timed out"));
				}, options.timeoutMs)
			: null;
		if (options.onStdout) child.stdout?.on("data", options.onStdout);
		child.stderr?.on("data", (data: Buffer) => {
			const text = data.toString();
			options.onStderr?.(text);
			// Keep error text only; `-progress` key=value lines would bury it.
			const errors = text.replaceAll(/^[a-z_]+=.*$\n?/gm, "");
			if (errors) stderrTail = (stderrTail + errors).slice(-4096);
		});
		child.on("error", (error) => finish(error));
		child.on("close", (code) => {
			if (code === 0) finish(null);
			else finish(new Error(stderrTail.trim() || `ffmpeg exited with code ${code}`));
		});
	});
}

/** Collects stdout f32le samples into an aligned Float32Array per chunk. */
function createF32Reader(onSamples: (samples: Float32Array) => void) {
	let leftover: Buffer | null = null;
	return (data: Buffer) => {
		const buffer = leftover ? Buffer.concat([leftover, data]) : data;
		const usable = buffer.length - (buffer.length % Float32Array.BYTES_PER_ELEMENT);
		leftover = usable < buffer.length ? Buffer.from(buffer.subarray(usable)) : null;
		onSamples(
			new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + usable)),
		);
	};
}

async function listFilters(ffmpegPath: string): Promise<Set<string>> {
	let output = "";
	await runFfmpeg(ffmpegPath, ["-hide_banner", "-filters"], {
		onStdout: (data) => {
			output += data.toString();
		},
		timeoutMs: PROBE_TIMEOUT_MS,
	});
	const names = new Set<string>();
	for (const line of output.split(/\r?\n/)) {
		// " TSC afftdn            A->A       Denoise audio samples using FFT."
		const match = /^\s*[A-Z.|]{2,3}\s+(\S+)\s+\S+->\S+/.exec(line);
		if (match) names.add(match[1]);
	}
	return names;
}

/**
 * afftdn delays its output by a window that depends on the FFmpeg build and the sample rate
 * (1200 samples at 48 kHz in FFmpeg 6.0). Measured once per binary with an impulse.
 */
async function measureLatencySamples(ffmpegPath: string): Promise<number> {
	let best = -1;
	let bestValue = 0;
	let offset = 0;
	await runFfmpeg(
		ffmpegPath,
		[
			"-v",
			"error",
			"-nostdin",
			"-f",
			"lavfi",
			"-i",
			String.raw`aevalsrc=if(eq(n\,${PROBE_IMPULSE_SAMPLE})\,0.5\,0):s=${VOICE_CLEANUP_SAMPLE_RATE}:d=1`,
			"-af",
			`afftdn=nr=${VOICE_CLEANUP_REDUCTION_DB}:nf=-50`,
			"-f",
			"f32le",
			"pipe:1",
		],
		{
			onStdout: createF32Reader((samples) => {
				for (let index = 0; index < samples.length; index += 1) {
					const value = Math.abs(samples[index]);
					if (value > bestValue) {
						bestValue = value;
						best = offset + index;
					}
				}
				offset += samples.length;
			}),
			timeoutMs: PROBE_TIMEOUT_MS,
		},
	);
	const latency = best - PROBE_IMPULSE_SAMPLE;
	if (best < 0 || bestValue < 0.1 || latency < 0 || latency >= VOICE_CLEANUP_SAMPLE_RATE / 2) {
		throw new Error(`afftdn latency probe failed (peak ${bestValue} at ${best})`);
	}
	return latency;
}

/**
 * Whether this FFmpeg has every filter the cleanup uses, and afftdn's latency. The binary can be
 * a system FFmpeg (see `getFfmpegBinaryPath`), so nothing is assumed. Cached per binary.
 */
export function probeVoiceCleanupSupport(ffmpegPath: string): Promise<VoiceCleanupSupport> {
	let probe = supportByBinary.get(ffmpegPath);
	if (!probe) {
		probe = (async (): Promise<VoiceCleanupSupport> => {
			try {
				const filters = await listFilters(ffmpegPath);
				const missing = VOICE_CLEANUP_REQUIRED_FILTERS.filter((name) => !filters.has(name));
				if (missing.length > 0) {
					return {
						supported: false,
						reason: `missing FFmpeg filters: ${missing.join(", ")}`,
					};
				}
				return { supported: true, latencySamples: await measureLatencySamples(ffmpegPath) };
			} catch (error) {
				return { supported: false, reason: String(error) };
			}
		})();
		supportByBinary.set(ffmpegPath, probe);
	}
	return probe;
}

/**
 * Mean square of each 480-sample frame of the file's first audio track, mixed to mono at 48 kHz.
 * `alignToStart` counts frames from the start of the file's timeline (see the filter graph).
 */
async function measureFrameEnergies(
	ffmpegPath: string,
	inputPath: string,
	signal?: AbortSignal,
	alignToStart = false,
): Promise<number[]> {
	const meter = new FrameEnergyMeter();
	await runFfmpeg(
		ffmpegPath,
		[
			"-v",
			"error",
			"-nostdin",
			"-i",
			inputPath,
			"-map",
			"0:a:0",
			"-vn",
			...(alignToStart ? ["-af", "aresample=first_pts=0"] : []),
			"-ac",
			"1",
			"-ar",
			String(VOICE_CLEANUP_SAMPLE_RATE),
			"-f",
			"f32le",
			"-flush_packets",
			"0",
			"pipe:1",
		],
		{ onStdout: createF32Reader((samples) => meter.push(samples)), signal },
	);
	return meter.frames();
}

export function getVoiceCleanupCachePath(
	cacheDir: string,
	input: {
		sourcePath: string;
		size: number;
		mtimeMs: number;
		level: MicNoiseRemovalLevel;
		recordingTrack?: boolean;
	},
): string {
	// Truncated SHA-256 keeps names short. Copies named by the former SHA-1 key keep the
	// same `.<mic|recording>.<ext>` ending, so pruneVoiceCleanupCache ages them out too.
	const hash = createHash("sha256")
		.update(getVoiceCleanupFingerprint(input))
		.digest("hex")
		.slice(0, 24);
	const suffix = getVoiceCleanupTrackSuffix(input);
	return path.join(
		cacheDir,
		`${hash}.${suffix}.${getVoiceCleanupOutputExtension(input.sourcePath)}`,
	);
}

/** Keeps the newest cleaned copies; drops old ones and partial files left by a crashed job. */
export async function pruneVoiceCleanupCache(cacheDir: string, keep: string) {
	const entries = await fs.readdir(cacheDir).catch(() => [] as string[]);
	const now = Date.now();
	const files: Array<{ file: string; mtimeMs: number }> = [];
	for (const name of entries) {
		const file = path.join(cacheDir, name);
		const stat = await fs.stat(file).catch(() => null);
		if (!stat?.isFile()) continue;
		// Partial files are named `<hash>.partial-<pid>-<time>.<mic|recording>.<ext>` (see cleanMicTrack).
		if (name.includes(".partial-")) {
			if (now - stat.mtimeMs > STALE_PARTIAL_AGE_MS) await fs.rm(file, { force: true });
			continue;
		}
		if (/\.(?:mic|recording)\.(?:m4a|wav)$/.test(name)) {
			files.push({ file, mtimeMs: stat.mtimeMs });
		}
	}
	files.sort((left, right) => right.mtimeMs - left.mtimeMs);
	for (const [index, entry] of files.entries()) {
		if (entry.file === keep) continue;
		if (index >= MAX_CACHE_ENTRIES || now - entry.mtimeMs > MAX_CACHE_AGE_MS) {
			await fs.rm(entry.file, { force: true });
		}
	}
}

/**
 * Writes a cleaned copy of a mic track (never touches the original) into `cacheDir`, or reuses
 * the cached one. The copy is sample-aligned with the original and as long, so every trim, clip,
 * speed change and start delay maps onto it exactly as onto the original.
 *
 * `recordingTrack`: the source is a recording whose own audio track is the microphone alone (a
 * native recording without system audio). Its copy starts at the video's time zero and is named
 * to stand in for that track (see `getVoiceCleanupTrackSuffix`).
 */
export async function cleanMicTrack(options: {
	ffmpegPath: string;
	sourcePath: string;
	level: Exclude<MicNoiseRemovalLevel, "off">;
	cacheDir: string;
	recordingTrack?: boolean;
	onProgress?: (progress: number) => void;
	signal?: AbortSignal;
}): Promise<VoiceCleanupResult> {
	const { ffmpegPath, sourcePath, level, cacheDir, onProgress, signal } = options;
	const recordingTrack = options.recordingTrack === true;
	const support = await probeVoiceCleanupSupport(ffmpegPath);
	if (!support.supported) return { status: "unsupported", reason: support.reason };

	const stat = await fs.stat(sourcePath);
	const outputPath = getVoiceCleanupCachePath(cacheDir, {
		sourcePath,
		size: stat.size,
		mtimeMs: stat.mtimeMs,
		level,
		recordingTrack,
	});
	const cached = await fs.stat(outputPath).catch(() => null);
	if (cached?.isFile() && cached.size > 0) {
		const now = new Date();
		await fs.utimes(outputPath, now, now).catch(() => undefined);
		return { status: "ready", path: outputPath };
	}

	const frames = await measureFrameEnergies(ffmpegPath, sourcePath, signal, recordingTrack);
	const noise = findNoiseProfileWindow(frames);
	if (!noise) return { status: "skipped", reason: "no-noise-floor" };
	onProgress?.(0.05);

	await fs.mkdir(cacheDir, { recursive: true });
	const extension = getVoiceCleanupOutputExtension(sourcePath);
	const suffix = getVoiceCleanupTrackSuffix({ recordingTrack });
	const partialPath = outputPath.replace(
		new RegExp(String.raw`\.${suffix}\.${extension}$`),
		`.partial-${process.pid}-${Date.now()}.${suffix}.${extension}`,
	);
	const totalUs =
		((frames.length * VOICE_CLEANUP_FRAME_SAMPLES) / VOICE_CLEANUP_SAMPLE_RATE) * 1e6;
	let progressBuffer = "";
	try {
		await runFfmpeg(
			ffmpegPath,
			[
				"-v",
				"error",
				"-nostdin",
				"-nostats",
				"-progress",
				"pipe:2",
				"-y",
				"-i",
				sourcePath,
				"-ss",
				(noise.startSample / VOICE_CLEANUP_SAMPLE_RATE).toFixed(6),
				"-i",
				sourcePath,
				"-filter_complex",
				buildVoiceCleanupFilterGraph({
					level,
					latencySamples: support.latencySamples,
					noise,
					alignToStart: recordingTrack,
				}),
				"-map",
				"[out]",
				"-map_metadata",
				"-1",
				...(extension === "wav"
					? ["-c:a", "pcm_s16le"]
					: ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"]),
				partialPath,
			],
			{
				signal,
				onStderr: (text) => {
					if (!onProgress || totalUs <= 0) return;
					progressBuffer += text;
					const lines = progressBuffer.split("\n");
					progressBuffer = lines.pop() ?? "";
					for (const line of lines) {
						const match = /^out_time_us=(\d+)/.exec(line);
						if (match) {
							onProgress(0.05 + 0.95 * Math.min(1, Number(match[1]) / totalUs));
						}
					}
				},
			},
		);
		await fs.rename(partialPath, outputPath);
	} catch (error) {
		await fs.rm(partialPath, { force: true }).catch(() => undefined);
		throw error;
	}
	await pruneVoiceCleanupCache(cacheDir, outputPath).catch(() => undefined);
	return { status: "ready", path: outputPath };
}
