import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { getFfmpegBinaryPath, getFfprobeBinaryPath } from "../ffmpeg/binary";

/**
 * What ffmpeg and ffprobe say about a recorded media file: durations, the embedded audio
 * stream and whether its samples decode.
 */

const execFileAsync = promisify(execFile);
const RECORDING_AUDIO_MUX_MIN_TIMEOUT_MS = 5 * 60 * 1000;
const RECORDING_AUDIO_MUX_MAX_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export type VideoStreamDurationProbe = {
	durationSeconds: number | null;
	frameCount: number | null;
	frameRate: number | null;
};

export async function getFileSizeIfPresent(filePath: string | null | undefined) {
	if (!filePath) {
		return null;
	}

	try {
		const stat = await fs.stat(filePath);
		return stat.size;
	} catch {
		return null;
	}
}

export function parseFfmpegDurationSeconds(stderr: string) {
	const match = /Duration:\s+(\d+):(\d+):(\d+(?:\.\d+)?)/i.exec(stderr);
	if (!match) {
		return null;
	}

	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	const seconds = Number(match[3]);
	if (![hours, minutes, seconds].every(Number.isFinite)) {
		return null;
	}

	return hours * 3600 + minutes * 60 + seconds;
}

export function getRecordingAudioMuxTimeoutMs(durationSeconds: number) {
	if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
		return RECORDING_AUDIO_MUX_MIN_TIMEOUT_MS;
	}

	const realtimeMuxBudgetMs = Math.ceil(durationSeconds * 1000) + 60 * 1000;
	return Math.min(
		RECORDING_AUDIO_MUX_MAX_TIMEOUT_MS,
		Math.max(RECORDING_AUDIO_MUX_MIN_TIMEOUT_MS, realtimeMuxBudgetMs),
	);
}

/** Probe the duration of a media file (in seconds) using the container header. */
export async function probeMediaDurationSeconds(filePath: string): Promise<number> {
	const start = Date.now();
	const ffmpegPath = getFfmpegBinaryPath();
	try {
		await execFileAsync(ffmpegPath, ["-i", filePath, "-hide_banner"], { timeout: 5000 });
	} catch (error) {
		const stderr = (error as NodeJS.ErrnoException & { stderr?: string })?.stderr ?? "";
		const duration = parseFfmpegDurationSeconds(stderr);
		if (duration !== null) {
			return duration;
		}
	} finally {
		console.log(`[PERF:MAIN] probeMediaDurationSeconds: COMPLETED in ${Date.now() - start}ms`);
	}
	return 0;
}

function parsePositiveNumber(value: unknown) {
	let parsed = Number.NaN;
	if (typeof value === "number") parsed = value;
	else if (typeof value === "string") parsed = Number(value);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveInteger(value: unknown) {
	const parsed = parsePositiveNumber(value);
	return parsed === null ? null : Math.max(0, Math.round(parsed));
}

function parseFrameRate(value: unknown) {
	if (typeof value !== "string") {
		return null;
	}
	const [numeratorRaw, denominatorRaw] = value.split("/");
	const numerator = Number(numeratorRaw);
	const denominator = Number(denominatorRaw);
	if (
		!Number.isFinite(numerator) ||
		!Number.isFinite(denominator) ||
		numerator <= 0 ||
		denominator <= 0
	) {
		return null;
	}

	return numerator / denominator;
}

export function parseFfprobeVideoStreamDuration(output: string): VideoStreamDurationProbe | null {
	const parsed = JSON.parse(output) as {
		streams?: Array<{
			duration?: unknown;
			nb_frames?: unknown;
			nb_read_frames?: unknown;
			avg_frame_rate?: unknown;
			r_frame_rate?: unknown;
		}>;
	};
	const stream = parsed.streams?.[0];
	if (!stream) {
		return null;
	}

	const frameRate = parseFrameRate(stream.avg_frame_rate) ?? parseFrameRate(stream.r_frame_rate);
	const frameCount =
		parsePositiveInteger(stream.nb_read_frames) ?? parsePositiveInteger(stream.nb_frames);
	const streamDuration = parsePositiveNumber(stream.duration);
	const frameDerivedDuration =
		frameCount !== null && frameRate !== null && frameRate > 0 ? frameCount / frameRate : null;

	return {
		durationSeconds: streamDuration ?? frameDerivedDuration,
		frameCount,
		frameRate,
	};
}

export async function probeVideoStreamDuration(
	filePath: string,
): Promise<VideoStreamDurationProbe | null> {
	const start = Date.now();
	try {
		const result = await execFileAsync(
			getFfprobeBinaryPath(),
			[
				"-v",
				"error",
				"-select_streams",
				"v:0",
				"-show_entries",
				"stream=duration,nb_frames,nb_read_frames,avg_frame_rate,r_frame_rate",
				"-of",
				"json",
				filePath,
			],
			{ timeout: 30000, maxBuffer: 2 * 1024 * 1024 },
		);
		const stdout = typeof result === "string" ? result : result.stdout;
		return parseFfprobeVideoStreamDuration(stdout);
	} catch {
		return null;
	} finally {
		console.log(`[PERF:MAIN] probeVideoStreamDuration: COMPLETED in ${Date.now() - start}ms`);
	}
}

export async function probeVideoStreamDurationSeconds(filePath: string): Promise<number> {
	const probe = await probeVideoStreamDuration(filePath);
	return probe?.durationSeconds && probe.durationSeconds > 0
		? probe.durationSeconds
		: probeMediaDurationSeconds(filePath);
}

export async function getEmbeddedAudioInfo(videoPath: string) {
	const ffmpegPath = getFfmpegBinaryPath();
	let stderr = "";

	try {
		const result = await execFileAsync(
			ffmpegPath,
			["-hide_banner", "-i", videoPath, "-map", "0:a:0", "-frames:a", "1", "-f", "null", "-"],
			{ timeout: 20000, maxBuffer: 10 * 1024 * 1024 },
		);
		stderr = result.stderr;
	} catch (error) {
		stderr = (error as NodeJS.ErrnoException & { stderr?: string }).stderr ?? "";
	}

	const hasAudio = hasAudioStreamLine(stderr);
	return {
		hasAudio,
		nativeMacMix:
			hasAudio && hasNativeMacMixTag(stderr) && (await hasDecodableAudioSamples(videoPath)),
	};
}

/**
 * Whether ffmpeg's metadata listing has the native macOS mix tag on a line of its own. Only
 * spaces and tabs (and a CR) pad the line, so each line is matched in linear time.
 */
export function hasNativeMacMixTag(stderr: string) {
	return /^[ \t]*framelo_audio_mix[ \t]*:[ \t]*system-microphone-v1[ \t\r]*$/m.test(stderr);
}

/**
 * Whether ffmpeg's stream listing has an audio stream: a line with `Stream #` and, later on
 * the same line, `Audio:`. Plain string search, so a long line can't make it backtrack.
 */
export function hasAudioStreamLine(stderr: string) {
	return stderr.split(/[\n\r\u2028\u2029]/).some((line) => {
		const lower = line.toLowerCase();
		const streamIndex = lower.indexOf("stream #");
		return streamIndex >= 0 && lower.includes("audio:", streamIndex + "stream #".length);
	});
}

/** Require decoded samples, including digital silence, rather than just a stream header. */
export async function hasDecodableAudioSamples(filePath: string) {
	if (((await getFileSizeIfPresent(filePath)) ?? 0) <= 0) return false;
	try {
		const { stdout } = await execFileAsync(
			getFfmpegBinaryPath(),
			[
				"-v",
				"error",
				"-nostdin",
				"-xerror",
				"-i",
				filePath,
				"-map",
				"0:a:0",
				"-frames:a",
				"1",
				"-ac",
				"1",
				"-f",
				"s16le",
				"pipe:1",
			],
			{ encoding: "buffer", timeout: 20000, maxBuffer: 1024 * 1024 },
		);
		return stdout.length >= 2;
	} catch {
		return false;
	}
}
