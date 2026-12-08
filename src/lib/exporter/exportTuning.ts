import { clamp } from "@/lib/valueNormalization";
import type { ExportEncodeBackend, ExportEncodingMode } from "./types";

const DEFAULT_ENCODING_MODE: ExportEncodingMode = "balanced";
type WebCodecsLatencyMode = "quality" | "realtime";
const BASELINE_PIXELS_PER_SECOND = 1280 * 720 * 60;

const TARGET_QUEUE_SECONDS: Record<ExportEncodingMode, number> = {
	fast: 1.25,
	balanced: 2,
	quality: 2.4,
};

const MIN_QUEUE_LIMIT: Record<ExportEncodingMode, number> = {
	fast: 36,
	balanced: 72,
	quality: 96,
};

const MAX_QUEUE_LIMIT: Record<ExportEncodingMode, number> = {
	fast: 96,
	balanced: 120,
	quality: 180,
};

const KEYFRAME_INTERVAL_SECONDS: Record<ExportEncodingMode, number> = {
	fast: 4,
	balanced: 3,
	quality: 2.5,
};

function normalizeEncodingMode(encodingMode?: ExportEncodingMode): ExportEncodingMode {
	return encodingMode ?? DEFAULT_ENCODING_MODE;
}

function getEffectiveHardwareConcurrency(hardwareConcurrency?: number): number {
	if (typeof hardwareConcurrency === "number" && Number.isFinite(hardwareConcurrency)) {
		return Math.max(1, Math.floor(hardwareConcurrency));
	}

	if (
		typeof navigator !== "undefined" &&
		typeof navigator.hardwareConcurrency === "number" &&
		Number.isFinite(navigator.hardwareConcurrency)
	) {
		return Math.max(1, Math.floor(navigator.hardwareConcurrency));
	}

	return 8;
}

function getRelativePixelRate(width: number, height: number, frameRate: number): number {
	return (
		(Math.max(1, width) * Math.max(1, height) * Math.max(1, frameRate)) /
		BASELINE_PIXELS_PER_SECOND
	);
}

export interface ExportBackpressureProfile {
	name: string;
	maxEncodeQueue: number;
	maxDecodeQueue: number;
	maxPendingFrames: number;
	maxInFlightNativeWrites: number;
}

interface ExportBackpressureProfileOptions {
	encodeBackend: ExportEncodeBackend;
	width: number;
	height: number;
	frameRate: number;
	encodingMode?: ExportEncodingMode;
	hardwareConcurrency?: number;
}

// VideoToolbox's real-time mode encodes about half as fast as its default
// mode for offline exports (~120 vs ~250 fps at 1440p on Apple Silicon) and
// undershoots the requested bitrate, so every encoding mode prefers "quality".
export const WEBCODECS_LATENCY_MODE_PREFERENCES: readonly WebCodecsLatencyMode[] = [
	"quality",
	"realtime",
];

export function getWebCodecsEncodeQueueLimit(
	frameRate: number,
	encodingMode?: ExportEncodingMode,
): number {
	const resolvedEncodingMode = normalizeEncodingMode(encodingMode);
	const targetLimit = Math.round(frameRate * TARGET_QUEUE_SECONDS[resolvedEncodingMode]);

	return clamp(
		targetLimit,
		MIN_QUEUE_LIMIT[resolvedEncodingMode],
		MAX_QUEUE_LIMIT[resolvedEncodingMode],
	);
}

export function getWebCodecsKeyFrameInterval(
	frameRate: number,
	encodingMode?: ExportEncodingMode,
): number {
	const resolvedEncodingMode = normalizeEncodingMode(encodingMode);
	return Math.max(1, Math.round(frameRate * KEYFRAME_INTERVAL_SECONDS[resolvedEncodingMode]));
}

/**
 * Frames queued ahead of the H.264 encoder on the streaming native path.
 *
 * Chromium only keeps a handful of encodes in flight per VideoEncoder, so a
 * deeper queue does not raise VideoToolbox throughput; every queued frame is a
 * full-resolution GPU snapshot though (about 15 MB at 1440p). Measured on Apple
 * Silicon at 2560x1440: 64 queued frames peaked at 6.5 GB of process footprint
 * versus 4.9 GB with 8, with equal or better throughput.
 */
export const NATIVE_H264_ENCODE_QUEUE_LIMIT = 8;

/**
 * Frames outstanding (queued or in flight) on the WebCodecs + JS muxer path.
 * More than ~16 only pins full-resolution GPU frames without improving
 * VideoToolbox throughput (60 s 1440p: 120 frames peaked at 6.6 GB footprint
 * vs 5.0 GB with 16 at the same speed).
 */
export function capWebCodecsEncodeQueueLimit(limit: number): number {
	return Math.min(limit, 16);
}

export function getExportBackpressureProfile(
	options: ExportBackpressureProfileOptions,
): ExportBackpressureProfile {
	const hardwareConcurrency = getEffectiveHardwareConcurrency(options.hardwareConcurrency);
	const relativePixelRate = getRelativePixelRate(
		options.width,
		options.height,
		options.frameRate,
	);
	const isLowCoreSystem = hardwareConcurrency <= 4;
	const isHighCoreSystem = hardwareConcurrency >= 8;
	const isHeavyWorkload = relativePixelRate >= 1.5;
	const isExtremeWorkload = relativePixelRate >= 3;
	const maxEncodeQueue = getWebCodecsEncodeQueueLimit(options.frameRate, options.encodingMode);

	if (options.encodeBackend === "ffmpeg") {
		if (isLowCoreSystem || isExtremeWorkload) {
			return {
				name: "native-conservative",
				maxEncodeQueue,
				maxDecodeQueue: 8,
				maxPendingFrames: 16,
				maxInFlightNativeWrites: 2,
			};
		}

		if (isHighCoreSystem && !isHeavyWorkload) {
			return {
				name: "native-balanced-plus",
				maxEncodeQueue,
				maxDecodeQueue: 14,
				maxPendingFrames: 40,
				maxInFlightNativeWrites: 8,
			};
		}

		return {
			name: "native-balanced",
			maxEncodeQueue,
			maxDecodeQueue: 12,
			maxPendingFrames: 28,
			maxInFlightNativeWrites: 4,
		};
	}

	if (isLowCoreSystem || isExtremeWorkload) {
		return {
			name: "webcodecs-conservative",
			maxEncodeQueue,
			maxDecodeQueue: 8,
			maxPendingFrames: 20,
			maxInFlightNativeWrites: 1,
		};
	}

	if (isHighCoreSystem && !isHeavyWorkload) {
		return {
			name: "webcodecs-balanced-plus",
			maxEncodeQueue,
			maxDecodeQueue: 12,
			maxPendingFrames: 32,
			maxInFlightNativeWrites: 1,
		};
	}

	return {
		name: "webcodecs-balanced",
		maxEncodeQueue,
		maxDecodeQueue: 10,
		maxPendingFrames: 24,
		maxInFlightNativeWrites: 1,
	};
}
