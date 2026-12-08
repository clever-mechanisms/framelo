import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { createAudioMixTempPath } from "./audioMixTempFiles";
import {
	getRecordingAudioMuxTimeoutMs,
	hasDecodableAudioSamples,
	probeVideoStreamDurationSeconds,
} from "./mediaProbe";
import { readMovieHeader, validateRecordedVideo } from "./videoValidation";

const execFileAsync = promisify(execFile);

/**
 * Duration of a finalized recording for the mix's `-t`: the movie header answers in
 * about a millisecond; ffprobe (~90 ms) is the fallback for files without one.
 */
export async function readRecordingDurationSeconds(videoPath: string): Promise<number> {
	const movie = await readMovieHeader(videoPath).catch(() => null);
	if (movie && Number.isFinite(movie.durationSeconds) && movie.durationSeconds > 0) {
		return movie.durationSeconds;
	}
	return probeVideoStreamDurationSeconds(videoPath);
}

export type MixNativeMacAudioOptions = {
	/** Staging file for the mix (default: a fresh `createAudioMixTempPath`). */
	outputPath?: string;
	/**
	 * False leaves the validated mix at `outputPath` instead of renaming it over the
	 * video, so a caller can publish it later (see backgroundAudioMix.ts).
	 */
	publish?: boolean;
	/** Aborting kills ffmpeg and removes the staging file. */
	signal?: AbortSignal;
};

/** Keep a directly playable mix alongside the original editable audio companions. */
export async function mixNativeMacAudioIntoVideo(
	videoPath: string,
	systemAudioPath: string,
	microphonePath: string,
	knownDurationSeconds?: number,
	options: MixNativeMacAudioOptions = {},
) {
	const durationSeconds =
		Number.isFinite(knownDurationSeconds) && (knownDurationSeconds as number) > 0
			? (knownDurationSeconds as number)
			: await readRecordingDurationSeconds(videoPath);
	if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
		throw new Error("Cannot determine the recording duration for its audio mix.");
	}
	const outputPath = options.outputPath ?? createAudioMixTempPath(videoPath);
	const publish = options.publish !== false;
	let keepOutput = false;
	try {
		options.signal?.throwIfAborted();
		await execFileAsync(
			getFfmpegBinaryPath(),
			[
				"-v",
				"error",
				"-nostdin",
				"-xerror",
				"-i",
				videoPath,
				"-i",
				systemAudioPath,
				"-i",
				microphonePath,
				"-filter_complex",
				// Native queues already pad both sources from recording time zero.
				// Keep their gain, leave headroom for AAC peaks, and compensate limiter latency.
				"[1:a:0]aresample=48000,apad[s];[2:a:0]aresample=48000,apad[m];" +
					"[s][m]amix=inputs=2:duration=longest:normalize=0," +
					"alimiter=limit=0.85:level=false:latency=true[mix]",
				"-map",
				"0:v:0",
				"-map",
				"[mix]",
				"-map_metadata",
				"0",
				"-c:v",
				"copy",
				"-c:a",
				"aac",
				"-b:a",
				"192k",
				"-t",
				String(durationSeconds),
				"-metadata",
				"framelo_audio_mix=system-microphone-v1",
				"-movflags",
				"+faststart+use_metadata_tags",
				"-f",
				"mp4",
				outputPath,
			],
			{
				timeout: getRecordingAudioMuxTimeoutMs(durationSeconds),
				killSignal: "SIGKILL",
				maxBuffer: 1024 * 1024,
				signal: options.signal,
			},
		);
		// Both checks decode one frame each; they are independent, so they run together.
		const [, mixDecodable] = await Promise.all([
			validateRecordedVideo(outputPath),
			hasDecodableAudioSamples(outputPath),
		]);
		if (!mixDecodable) {
			throw new Error("The recording audio mix contains no decodable samples.");
		}
		options.signal?.throwIfAborted();
		await fs.chmod(outputPath, (await fs.stat(videoPath)).mode);
		if (!publish) {
			keepOutput = true;
			return outputPath;
		}
		// A sibling rename publishes the completed file atomically. Failure leaves
		// the native recording and both original audio companions available.
		await fs.rename(outputPath, videoPath);
		return videoPath;
	} finally {
		if (!keepOutput) await fs.rm(outputPath, { force: true });
	}
}
