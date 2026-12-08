import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { NativeVideoMetadataProbe } from "../../../shared/ipc/types";

export type { NativeVideoMetadataProbe } from "../../../shared/ipc/types";

const execFileAsync = promisify(execFile);

export function parseFfmpegDurationSeconds(value: string): number | null {
	const parts = value.trim().split(":");
	if (parts.length !== 3) {
		return null;
	}

	const [hours, minutes, seconds] = parts.map(Number);
	if (![hours, minutes, seconds].every(Number.isFinite)) {
		return null;
	}

	return hours * 3600 + minutes * 60 + seconds;
}

export function parseFfmpegFrameRate(line: string): number | null {
	const fpsMatch = /,\s*(\d+(?:\.\d+)?)\s*fps\b/i.exec(line);
	if (fpsMatch) {
		const frameRate = Number(fpsMatch[1]);
		return Number.isFinite(frameRate) && frameRate > 0 ? frameRate : null;
	}

	const tbrMatch = /,\s*(\d+(?:\.\d+)?)\s*tbr\b/i.exec(line);
	if (tbrMatch) {
		const frameRate = Number(tbrMatch[1]);
		return Number.isFinite(frameRate) && frameRate > 0 ? frameRate : null;
	}

	return null;
}

export function parseNativeVideoMetadataProbeOutput(
	output: string,
): NativeVideoMetadataProbe | null {
	const durationMatch = /Duration:\s*([\d:.]+),\s*start:\s*(-?\d+(?:\.\d+)?)/i.exec(output);
	const duration = durationMatch ? parseFfmpegDurationSeconds(durationMatch[1]) : null;
	if (!duration || duration <= 0) {
		return null;
	}

	const mediaStartTime = durationMatch ? Number(durationMatch[2]) : 0;
	const lines = output.split(/\r?\n/);
	const videoLine = lines.find((line) => /\bVideo:\s*/i.test(line));
	if (!videoLine) {
		return null;
	}

	const dimensions = parseVideoDimensions(videoLine);
	if (!dimensions) {
		return null;
	}

	const videoCodecMatch = /Video:\s*([^,\r\n]+)/i.exec(videoLine);
	const videoStartMatch = /\bstart:\s*(-?\d+(?:\.\d+)?)/i.exec(videoLine);
	const frameRate = parseFfmpegFrameRate(videoLine) ?? 60;
	const audio = parseAudioStream(lines);

	return {
		width: dimensions.width,
		height: dimensions.height,
		duration,
		mediaStartTime: Number.isFinite(mediaStartTime) ? mediaStartTime : 0,
		streamStartTime: videoStartMatch ? Number(videoStartMatch[1]) : mediaStartTime,
		streamDuration: duration,
		frameRate,
		codec: videoCodecMatch?.[1]?.trim() || "unknown",
		hasAudio: audio.hasAudio,
		audioCodec: audio.audioCodec,
		audioSampleRate: audio.audioSampleRate,
	};
}

function parseVideoDimensions(videoLine: string): { width: number; height: number } | null {
	const dimensionsMatch = /,\s*(\d{2,5})x(\d{2,5})(?:[,\s]|$)/.exec(videoLine);
	if (!dimensionsMatch) {
		return null;
	}

	const width = Number(dimensionsMatch[1]);
	const height = Number(dimensionsMatch[2]);
	if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
		return null;
	}
	return { width, height };
}

function parseAudioStream(lines: string[]): {
	hasAudio: boolean;
	audioCodec: string | undefined;
	audioSampleRate: number | undefined;
} {
	const audioLine = lines.find((line) => /\bAudio:\s*/i.test(line));
	if (!audioLine) {
		return { hasAudio: false, audioCodec: undefined, audioSampleRate: undefined };
	}
	const audioCodecMatch = /Audio:\s*([^,\r\n]+)/i.exec(audioLine);
	const audioSampleRateMatch = /,\s*(\d+)\s*Hz\b/i.exec(audioLine);
	return {
		hasAudio: true,
		audioCodec: audioCodecMatch?.[1]?.trim(),
		audioSampleRate: audioSampleRateMatch ? Number(audioSampleRateMatch[1]) : undefined,
	};
}

export async function probeNativeVideoMetadata(
	ffmpegPath: string,
	inputPath: string,
	signal?: AbortSignal,
): Promise<NativeVideoMetadataProbe> {
	let output = "";
	try {
		const result = await execFileAsync(ffmpegPath, ["-hide_banner", "-i", inputPath], {
			signal,
			timeout: 30_000,
			maxBuffer: 4 * 1024 * 1024,
		});
		output = `${result.stdout}\n${result.stderr}`;
	} catch (error) {
		signal?.throwIfAborted();
		const processOutput = error as { stdout?: unknown; stderr?: unknown };
		output = [processOutput.stdout, processOutput.stderr]
			.filter((value): value is string => typeof value === "string")
			.join("\n");
		if (!output) {
			throw error;
		}
	}

	const metadata = parseNativeVideoMetadataProbeOutput(output);
	if (!metadata) {
		throw new Error("Unable to parse native video metadata from FFmpeg output");
	}

	return metadata;
}
