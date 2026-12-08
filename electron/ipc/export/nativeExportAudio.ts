import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import { app } from "electron";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import {
	getEditedAudioExtension,
	type NativeVideoAudioMuxMetrics,
	type NativeVideoExportFinishOptions,
} from "../nativeVideoExport";
import { createTempFileToken, removeTemporaryExportFile } from "./exportFiles";
import {
	buildNativeVideoAudioMuxArgs,
	buildPreparedSourceAudioArgs,
} from "./nativeExportAudioArgs";

const execFileAsync = promisify(execFile);
const getNowMs = () => performance.now();

export type PreparedNativeExportAudio = {
	audioPath: string;
	metrics: NativeVideoAudioMuxMetrics;
};

/**
 * Encodes the renderer's edited audio mix to AAC in the background so the
 * final mux only has to stream-copy it. Uses the same encoder settings as the
 * finalize-time path in {@link buildNativeVideoAudioMuxArgs}.
 */
export async function prepareNativeExportAudio(
	editedAudioData: ArrayBuffer,
	editedAudioMimeType?: string | null,
): Promise<PreparedNativeExportAudio> {
	const ffmpegPath = getFfmpegBinaryPath();
	const basePath = path.join(
		app.getPath("temp"),
		`framelo-export-audio-${Date.now()}-${createTempFileToken()}`,
	);
	const inputPath = `${basePath}${getEditedAudioExtension(editedAudioMimeType)}`;
	const audioPath = `${basePath}-prepared.m4a`;
	const metrics: NativeVideoAudioMuxMetrics = {};
	let succeeded = false;

	try {
		const writeStartedAt = getNowMs();
		await fs.writeFile(inputPath, Buffer.from(editedAudioData));
		metrics.tempEditedAudioWriteMs = getNowMs() - writeStartedAt;
		metrics.tempEditedAudioBytes = editedAudioData.byteLength;

		const encodeStartedAt = getNowMs();
		await execFileAsync(
			ffmpegPath,
			[
				"-y",
				"-hide_banner",
				"-loglevel",
				"error",
				"-i",
				inputPath,
				"-vn",
				"-c:a",
				"aac",
				"-b:a",
				"192k",
				audioPath,
			],
			{ timeout: 15 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 },
		);
		metrics.preparedAudioEncodeMs = getNowMs() - encodeStartedAt;
		succeeded = true;
		return { audioPath, metrics };
	} finally {
		await removeTemporaryExportFile(inputPath);
		if (!succeeded) {
			await removeTemporaryExportFile(audioPath);
		}
	}
}

/**
 * Encodes the finalize-time audio track (trimmed, speed-mapped or transcoded
 * source audio) while video frames are still encoding, so the final mux only
 * stream-copies it. The video path is encoder bound and leaves the CPU idle.
 */
export async function prepareNativeExportSourceAudio(
	options: NativeVideoExportFinishOptions,
): Promise<PreparedNativeExportAudio> {
	const ffmpegPath = getFfmpegBinaryPath();
	const audioPath = path.join(
		app.getPath("temp"),
		`framelo-export-audio-${Date.now()}-${createTempFileToken()}-prepared.m4a`,
	);
	const args = buildPreparedSourceAudioArgs(options, audioPath);
	const metrics: NativeVideoAudioMuxMetrics = {};
	const encodeStartedAt = getNowMs();
	try {
		await execFileAsync(ffmpegPath, args, {
			timeout: 15 * 60 * 1000,
			maxBuffer: 20 * 1024 * 1024,
		});
	} catch (error) {
		await removeTemporaryExportFile(audioPath);
		throw error;
	}
	metrics.preparedAudioEncodeMs = getNowMs() - encodeStartedAt;
	return { audioPath, metrics };
}

/** Mux options that stream-copy prepared AAC instead of encoding the edited mix again. */
export function buildPreparedAudioMuxOptions(
	prepared: PreparedNativeExportAudio,
	options: NativeVideoExportFinishOptions,
): NativeVideoExportFinishOptions {
	return {
		audioMode: "copy-source",
		audioSourcePath: prepared.audioPath,
		audioSourceCodec: "aac",
		outputDurationSec: options.outputDurationSec,
	};
}

const FFMPEG_STREAM_PREFIX = /Stream #\d+:\d/;
const FFMPEG_AUDIO_MARKER = ": Audio: ";

/** Returns FFmpeg's description of the first audio stream, e.g. "aac (LC) (mp4a / 0x6134706D)". */
export function parseFfmpegAudioStreamCodec(probeOutput: string): string | null {
	// Line by line with plain string search: one regex spanning the line backtracks
	// quadratically on long lines that repeat `Stream #`.
	for (const line of probeOutput.split("\n")) {
		const stream = FFMPEG_STREAM_PREFIX.exec(line);
		if (!stream) continue;
		const audioIndex = line.indexOf(FFMPEG_AUDIO_MARKER, stream.index + stream[0].length);
		if (audioIndex < 0) continue;
		return (
			line
				.slice(audioIndex + FFMPEG_AUDIO_MARKER.length)
				.split(",")[0]
				.trim() || null
		);
	}
	return null;
}

export async function probeAudioStreamCodec(
	ffmpegPath: string,
	inputPath: string,
): Promise<string | null> {
	let output = "";
	try {
		const result = await execFileAsync(ffmpegPath, ["-hide_banner", "-i", inputPath], {
			timeout: 10_000,
			maxBuffer: 4 * 1024 * 1024,
		});
		output = `${result.stdout}\n${result.stderr}`;
	} catch (error) {
		// `ffmpeg -i` without an output exits non-zero after printing the stream info.
		const processOutput = error as { stdout?: unknown; stderr?: unknown };
		output = [processOutput.stdout, processOutput.stderr]
			.filter((value): value is string => typeof value === "string")
			.join("\n");
	}

	return parseFfmpegAudioStreamCodec(output);
}

export async function muxNativeVideoExportAudio(
	videoPath: string,
	options: NativeVideoExportFinishOptions,
) {
	const audioMode = options.audioMode ?? "none";
	if (audioMode === "none") {
		return {
			outputPath: videoPath,
			metrics: {} as NativeVideoAudioMuxMetrics,
		};
	}

	const ffmpegPath = getFfmpegBinaryPath();
	const metrics: NativeVideoAudioMuxMetrics = {};
	const tempArtifacts: string[] = [];
	let audioInputPath = options.audioSourcePath ?? null;
	const useEditedTrackFiltergraph =
		audioMode === "edited-track" && options.editedTrackStrategy === "filtergraph-fast-path";

	if (audioMode === "edited-track" && !useEditedTrackFiltergraph) {
		if (!options.editedAudioData) {
			throw new Error("Edited audio data is missing for native export");
		}

		const extension = getEditedAudioExtension(options.editedAudioMimeType);
		audioInputPath = path.join(
			app.getPath("temp"),
			`framelo-export-audio-${Date.now()}-${createTempFileToken()}${extension}`,
		);
		const tempAudioWriteStartedAt = getNowMs();
		await fs.writeFile(audioInputPath, Buffer.from(options.editedAudioData));
		metrics.tempEditedAudioWriteMs = getNowMs() - tempAudioWriteStartedAt;
		metrics.tempEditedAudioBytes = options.editedAudioData.byteLength;
		tempArtifacts.push(audioInputPath);
	}

	if (!audioInputPath) {
		return {
			outputPath: videoPath,
			metrics,
		};
	}

	const outputPath = path.join(
		path.dirname(videoPath),
		`${path.basename(videoPath, path.extname(videoPath))}-final.mp4`,
	);

	let muxOptions = options;
	if (audioMode === "copy-source" && !options.audioSourceCodec) {
		// Sidecar tracks (e.g. the macOS helper's .mic.m4a) arrive without codec
		// metadata. Probing is far cheaper than re-encoding AAC that MP4 can carry
		// as-is, and avoids a lossy second generation.
		const probeStartedAt = getNowMs();
		const probedCodec = await probeAudioStreamCodec(ffmpegPath, audioInputPath).catch(
			() => null,
		);
		metrics.audioCodecProbeMs = getNowMs() - probeStartedAt;
		if (probedCodec) {
			muxOptions = { ...options, audioSourceCodec: probedCodec };
		}
	}

	const args = buildNativeVideoAudioMuxArgs(videoPath, audioInputPath, outputPath, muxOptions);

	try {
		const ffmpegExecStartedAt = getNowMs();
		await execFileAsync(ffmpegPath, args, {
			timeout: 15 * 60 * 1000,
			maxBuffer: 20 * 1024 * 1024,
		}).catch(async (error: unknown) => {
			// Every caller loses track of a partial output once this throws.
			await removeTemporaryExportFile(outputPath);
			throw error;
		});
		metrics.ffmpegExecMs = getNowMs() - ffmpegExecStartedAt;
		console.info("[native-video-export] Audio mux completed", {
			ffmpegExecMs: metrics.ffmpegExecMs,
			audioMode: options.audioMode,
			tempVideoBytes: metrics.tempVideoBytes,
			muxedVideoBytes: metrics.muxedVideoBytes,
		});
		await removeTemporaryExportFile(videoPath);
		return {
			outputPath,
			metrics,
		};
	} finally {
		await Promise.allSettled(
			tempArtifacts.map((artifactPath) => removeTemporaryExportFile(artifactPath)),
		);
	}
}

export async function muxExportedVideoAudioBuffer(
	videoData: ArrayBuffer,
	options: NativeVideoExportFinishOptions,
) {
	const tempVideoPath = path.join(
		app.getPath("temp"),
		`framelo-export-video-${Date.now()}-${createTempFileToken()}.mp4`,
	);
	const metrics: NativeVideoAudioMuxMetrics = {};
	let succeeded = false;
	let outputPath = tempVideoPath;

	try {
		const tempVideoWriteStartedAt = getNowMs();
		await fs.writeFile(tempVideoPath, Buffer.from(videoData));
		metrics.tempVideoWriteMs = getNowMs() - tempVideoWriteStartedAt;
		metrics.tempVideoBytes = videoData.byteLength;
		const finalized = await muxNativeVideoExportAudio(tempVideoPath, options);
		Object.assign(metrics, finalized.metrics);
		outputPath = finalized.outputPath;
		// Record byte size via stat instead of reading the whole file into a
		// Buffer — fs.readFile throws ERR_FS_FILE_TOO_LARGE on >2 GiB outputs.
		try {
			const stat = await fs.stat(outputPath);
			metrics.muxedVideoBytes = stat.size;
		} catch {
			// Stat failures are non-fatal; size is purely metric data.
		}
		succeeded = true;
		return {
			outputPath,
			metrics,
		};
	} finally {
		// Always remove the unmuxed intermediate when the muxer wrote a separate
		// file. Only remove the muxed output on failure — on success the caller
		// owns it and is responsible for moving/deleting it.
		const cleanupTargets: string[] = [];
		if (outputPath !== tempVideoPath) {
			cleanupTargets.push(tempVideoPath);
		}
		if (!succeeded) {
			cleanupTargets.push(outputPath);
		}
		if (cleanupTargets.length > 0) {
			await Promise.allSettled(
				cleanupTargets.map((target) => removeTemporaryExportFile(target)),
			);
		}
	}
}
