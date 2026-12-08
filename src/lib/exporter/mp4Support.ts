import type { ExportVideoCodec } from "./types";

export const DEFAULT_MP4_CODEC = "avc1.640033";
const MP4_CODEC_FALLBACK_LIST = [
	DEFAULT_MP4_CODEC,
	"avc1.4d4033",
	"avc1.420033",
	"avc1.4d401f",
	"avc1.42001f",
] as const;

/** H.264 High profile, level 5.2: the Annex B stream codec used by the native path. */
const NATIVE_STREAM_H264_CODEC = "avc1.640034";

/** Level 6.2, the highest: used when the output exceeds every level's limits. */
const HEVC_MAIN_TIER_TOP_LEVEL = [186, 35_651_584, 4_278_190_080] as const;

// HEVC Main profile / Main tier levels (ITU-T H.265 Table A.8):
// [level_idc, max luma picture size, max luma sample rate].
const HEVC_MAIN_TIER_LEVELS = [
	[123, 2_228_224, 133_693_440], // 4.1
	[153, 8_912_896, 534_773_760], // 5.1
	[156, 8_912_896, 1_069_547_520], // 5.2
	[183, 35_651_584, 2_139_095_040], // 6.1
	HEVC_MAIN_TIER_TOP_LEVEL, // 6.2
] as const;

/** Codec string for HEVC Main profile with the smallest level that fits the output. */
export function getHevcMp4Codec(width: number, height: number, frameRate: number): string {
	const lumaPictureSize = width * height;
	const lumaSampleRate = lumaPictureSize * frameRate;
	const level =
		HEVC_MAIN_TIER_LEVELS.find(
			([, maxPictureSize, maxSampleRate]) =>
				lumaPictureSize <= maxPictureSize && lumaSampleRate <= maxSampleRate,
		) ?? HEVC_MAIN_TIER_TOP_LEVEL;
	return `hvc1.1.6.L${level[0]}.B0`;
}

export function getVideoCodecFamily(codec: string): ExportVideoCodec {
	return /^(hvc1|hev1)\./i.test(codec) ? "hevc" : "h264";
}

/** The DOM typings do not include the WebCodecs HEVC codec-specific config yet. */
export type Mp4VideoEncoderConfig = VideoEncoderConfig & {
	hevc?: { format?: "annexb" | "hevc" };
};

/**
 * Encoder config for an Annex B elementary stream that ffmpeg stream-copies into MP4
 * (native export path). Bitrate mode and latency mode stay at the WebCodecs defaults.
 */
export function buildAnnexBVideoEncoderConfig(options: {
	videoCodec: ExportVideoCodec;
	width: number;
	height: number;
	frameRate: number;
	bitrate: number;
	hardwareAcceleration: VideoEncoderConfig["hardwareAcceleration"];
}): Mp4VideoEncoderConfig {
	const base = {
		width: options.width,
		height: options.height,
		bitrate: options.bitrate,
		framerate: options.frameRate,
		hardwareAcceleration: options.hardwareAcceleration,
	};
	if (options.videoCodec === "hevc") {
		return {
			...base,
			codec: getHevcMp4Codec(options.width, options.height, options.frameRate),
			hevc: { format: "annexb" },
		};
	}
	return { ...base, codec: NATIVE_STREAM_H264_CODEC, avc: { format: "annexb" } };
}

/**
 * Whether this system can encode HEVC at the given output size (hardware or software).
 * Exports fall back to H.264 when it cannot.
 */
export async function isHevcExportSupported(options: {
	width: number;
	height: number;
	frameRate: number;
	bitrate: number;
}): Promise<boolean> {
	if (
		typeof VideoEncoder === "undefined" ||
		typeof VideoEncoder.isConfigSupported !== "function"
	) {
		return false;
	}
	for (const hardwareAcceleration of ["prefer-hardware", "prefer-software"] as const) {
		try {
			const support = await VideoEncoder.isConfigSupported(
				buildAnnexBVideoEncoderConfig({
					...options,
					videoCodec: "hevc",
					hardwareAcceleration,
				}),
			);
			if (support.supported) {
				return true;
			}
		} catch {
			// Treat probe errors as unsupported.
		}
	}
	return false;
}

export type SupportedMp4EncoderPath = {
	codec: string;
	hardwareAcceleration: "prefer-hardware" | "prefer-software";
};

export type SupportedMp4Dimensions = {
	width: number;
	height: number;
	capped: boolean;
	encoderPath: SupportedMp4EncoderPath | null;
};

type ResolveMp4EncoderPathOptions = {
	width: number;
	height: number;
	frameRate: number;
	bitrate: number;
	codec?: string;
};

type ProbeSupportedMp4DimensionsOptions = {
	width: number;
	height: number;
	frameRate: number;
	codec?: string;
	getBitrate: (width: number, height: number) => number;
};

const encoderSupportCache = new Map<string, SupportedMp4EncoderPath | null>();
const supportedDimensionCache = new Map<string, SupportedMp4Dimensions>();

function normalizeEvenDimension(value: number): number {
	return Math.max(2, Math.floor(value / 2) * 2);
}

function buildEncoderSupportCacheKey(options: ResolveMp4EncoderPathOptions): string {
	return [
		options.codec ?? DEFAULT_MP4_CODEC,
		options.width,
		options.height,
		options.frameRate,
		options.bitrate,
	].join(":");
}

function scaleDimensions(
	width: number,
	height: number,
	scale: number,
): { width: number; height: number } {
	return {
		width: normalizeEvenDimension(width * scale),
		height: normalizeEvenDimension(height * scale),
	};
}

function appendEncoderCandidate(
	candidates: SupportedMp4EncoderPath[],
	candidate: SupportedMp4EncoderPath | null | undefined,
): void {
	if (!candidate) {
		return;
	}

	const alreadyIncluded = candidates.some((value) => {
		return (
			value.codec === candidate.codec &&
			value.hardwareAcceleration === candidate.hardwareAcceleration
		);
	});

	if (!alreadyIncluded) {
		candidates.push(candidate);
	}
}

export function getOrderedSupportedMp4EncoderCandidates(options: {
	codec?: string;
	preferredEncoderPath?: SupportedMp4EncoderPath | null;
}): SupportedMp4EncoderPath[] {
	const orderedCodecs = Array.from(
		new Set(
			[options.preferredEncoderPath?.codec, options.codec, ...MP4_CODEC_FALLBACK_LIST].filter(
				(value): value is string => typeof value === "string" && value.length > 0,
			),
		),
	);
	const candidates: SupportedMp4EncoderPath[] = [];

	if (options.preferredEncoderPath?.hardwareAcceleration === "prefer-hardware") {
		appendEncoderCandidate(candidates, options.preferredEncoderPath);
	}

	for (const codec of orderedCodecs) {
		appendEncoderCandidate(candidates, {
			codec,
			hardwareAcceleration: "prefer-hardware",
		});
	}

	if (options.preferredEncoderPath?.hardwareAcceleration === "prefer-software") {
		appendEncoderCandidate(candidates, options.preferredEncoderPath);
	}

	for (const codec of orderedCodecs) {
		appendEncoderCandidate(candidates, {
			codec,
			hardwareAcceleration: "prefer-software",
		});
	}

	return candidates;
}

async function resolveSupportedMp4EncoderPath(
	options: ResolveMp4EncoderPathOptions,
): Promise<SupportedMp4EncoderPath | null> {
	const codec = options.codec ?? DEFAULT_MP4_CODEC;
	const width = normalizeEvenDimension(options.width);
	const height = normalizeEvenDimension(options.height);
	const cacheKey = buildEncoderSupportCacheKey({ ...options, codec, width, height });
	const cachedResult = encoderSupportCache.get(cacheKey);

	if (cachedResult !== undefined) {
		return cachedResult;
	}

	const baseConfig: Omit<VideoEncoderConfig, "hardwareAcceleration"> = {
		codec,
		width,
		height,
		bitrate: options.bitrate,
		framerate: options.frameRate,
		latencyMode: "quality",
		bitrateMode: "variable",
	};

	for (const hardwareAcceleration of ["prefer-hardware", "prefer-software"] as const) {
		const support = await VideoEncoder.isConfigSupported({
			...baseConfig,
			hardwareAcceleration,
		});

		if (support.supported) {
			const result = { codec, hardwareAcceleration } satisfies SupportedMp4EncoderPath;
			encoderSupportCache.set(cacheKey, result);
			return result;
		}
	}

	encoderSupportCache.set(cacheKey, null);
	return null;
}

export async function probeSupportedMp4Dimensions(
	options: ProbeSupportedMp4DimensionsOptions,
): Promise<SupportedMp4Dimensions> {
	const codec = options.codec ?? DEFAULT_MP4_CODEC;
	const normalizedWidth = normalizeEvenDimension(options.width);
	const normalizedHeight = normalizeEvenDimension(options.height);
	const requestedBitrate = options.getBitrate(normalizedWidth, normalizedHeight);
	const dimensionCacheKey = [
		codec,
		normalizedWidth,
		normalizedHeight,
		options.frameRate,
		requestedBitrate,
	].join(":");
	const cachedResult = supportedDimensionCache.get(dimensionCacheKey);

	if (cachedResult) {
		return cachedResult;
	}

	const directPath = await resolveSupportedMp4EncoderPath({
		width: normalizedWidth,
		height: normalizedHeight,
		frameRate: options.frameRate,
		bitrate: requestedBitrate,
		codec,
	});

	if (directPath) {
		const result = {
			width: normalizedWidth,
			height: normalizedHeight,
			capped: false,
			encoderPath: directPath,
		} satisfies SupportedMp4Dimensions;
		supportedDimensionCache.set(dimensionCacheKey, result);
		return result;
	}

	let bestResult: SupportedMp4Dimensions | null = null;
	let low = 1;
	let high = 1000;

	while (low <= high) {
		const mid = Math.floor((low + high) / 2);
		const scale = mid / 1000;
		const candidateDimensions = scaleDimensions(normalizedWidth, normalizedHeight, scale);
		const candidatePath = await resolveSupportedMp4EncoderPath({
			width: candidateDimensions.width,
			height: candidateDimensions.height,
			frameRate: options.frameRate,
			bitrate: options.getBitrate(candidateDimensions.width, candidateDimensions.height),
			codec,
		});

		if (candidatePath) {
			bestResult = {
				width: candidateDimensions.width,
				height: candidateDimensions.height,
				capped:
					candidateDimensions.width !== normalizedWidth ||
					candidateDimensions.height !== normalizedHeight,
				encoderPath: candidatePath,
			};
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}

	const result =
		bestResult ??
		({
			width: normalizedWidth,
			height: normalizedHeight,
			capped: false,
			encoderPath: null,
		} satisfies SupportedMp4Dimensions);

	supportedDimensionCache.set(dimensionCacheKey, result);
	return result;
}
