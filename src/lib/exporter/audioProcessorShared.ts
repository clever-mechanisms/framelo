import type { AudioRegion, SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";
import {
	AUDIO_NORMALIZE_GATE_DBFS,
	AUDIO_NORMALIZE_MAX_GAIN,
	AUDIO_NORMALIZE_MAX_GAIN_DB,
	AUDIO_NORMALIZE_MIN_GAIN,
	AUDIO_NORMALIZE_MIN_GAIN_DB,
	AUDIO_NORMALIZE_PEAK_CEILING_LINEAR,
	AUDIO_NORMALIZE_TARGET_DBFS,
} from "@/lib/scene/model/audioTypes";
import type { ClipRegion, TrimRegion } from "@/lib/scene/model/clips";
import type { SpeedRegion } from "@/lib/scene/model/speed";

export type SourceTrackId = "mic" | "system" | "mixed";

export const AUDIO_BITRATE = 128_000;
export const DECODE_BACKPRESSURE_LIMIT = 20;
export const ENCODE_BACKPRESSURE_LIMIT = 20;
export const MIN_SPEED_REGION_DELTA_MS = 0.0001;
export const MP4_AUDIO_CODEC = "mp4a.40.2";
export const OFFLINE_AUDIO_SAMPLE_RATE = 48_000;
export const OFFLINE_ENCODE_CHUNK_FRAMES = 1024;
export const OFFLINE_CHUNK_DURATION_SEC = 30;

/**
 * Counts the frames a decoder emits before a stream's first presented sample. AAC
 * starts with encoder priming, which containers place before the stream's start
 * time: an edit list gives the first packets negative timestamps, and an iTunSMPB
 * tag moves the start time later. Kept, it delays the audio by about 44 ms.
 */
export function countPrimingFrames(
	streamStartTimeSec: number | undefined,
	firstChunkTimestampUs: number | null,
	sampleRate: number,
): number {
	if (
		typeof streamStartTimeSec !== "number" ||
		!Number.isFinite(streamStartTimeSec) ||
		firstChunkTimestampUs === null
	) {
		return 0;
	}
	return Math.max(
		0,
		Math.round((streamStartTimeSec - firstChunkTimestampUs / 1_000_000) * sampleRate),
	);
}
const OFFLINE_MIX_SOFT_LIMITER_THRESHOLD = 0.9;
const OFFLINE_MIX_SOFT_LIMITER_CEILING = 0.985;
const NORMALIZED_SOFT_LIMITER_THRESHOLD = 0.75;
const LOUDNESS_FRAME_DURATION_SEC = 0.05;
const LOUDNESS_ABSOLUTE_GATE_MEAN_SQ = 10 ** (AUDIO_NORMALIZE_GATE_DBFS / 10);
const LOUDNESS_RELATIVE_GATE_RATIO = 0.1; // -10 dB below absolute-gated mean

/** Measured active-signal loudness and bounded makeup gain for an audio buffer. */
export interface AudioLoudnessAnalysis {
	/** Active-signal RMS level in dBFS (`-Infinity` when silent). */
	activeRmsDbfs: number;
	/** Maximum absolute sample amplitude across all channels. */
	peakLinear: number;
	/** Bounded linear makeup gain to reach target loudness (1 for silent/unmeasurable audio). */
	makeupGain: number;
	/** True when no frame exceeded the silence gate threshold. */
	isSilent: boolean;
}

const NEUTRAL_LOUDNESS: AudioLoudnessAnalysis = {
	activeRmsDbfs: Number.NEGATIVE_INFINITY,
	peakLinear: 0,
	makeupGain: 1,
	isSilent: true,
};

function extractReadableChannels(buffer: AudioBuffer | null | undefined): Float32Array[] {
	if (!buffer || typeof buffer.getChannelData !== "function" || buffer.numberOfChannels <= 0) {
		return [];
	}
	const channels: Float32Array[] = [];
	for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
		const data = buffer.getChannelData(ch);
		if (data && data.length > 0) {
			channels.push(data);
		}
	}
	return channels;
}

function accumulateChannelSliceEnergy(
	data: Float32Array,
	start: number,
	end: number,
): { sumSq: number; sampleCount: number; peak: number } {
	const limit = Math.min(end, data.length);
	let sumSq = 0;
	let sampleCount = 0;
	let peak = 0;
	for (let i = start; i < limit; i += 1) {
		const sample = data[i];
		if (!Number.isFinite(sample)) continue;
		const abs = Math.abs(sample);
		if (abs > peak) peak = abs;
		sumSq += sample * sample;
		sampleCount += 1;
	}
	return { sumSq, sampleCount, peak };
}

function measureBlockEnergies(
	channels: Float32Array[],
	blockFrames: number,
): { blockMeanSqs: number[]; peakLinear: number } {
	const totalFrames = channels[0]?.length ?? 0;
	const blockMeanSqs: number[] = [];
	let peakLinear = 0;

	for (let start = 0; start < totalFrames; start += blockFrames) {
		const end = Math.min(totalFrames, start + blockFrames);
		let sumSq = 0;
		let sampleCount = 0;
		for (const data of channels) {
			const stats = accumulateChannelSliceEnergy(data, start, end);
			sumSq += stats.sumSq;
			sampleCount += stats.sampleCount;
			if (stats.peak > peakLinear) peakLinear = stats.peak;
		}
		if (sampleCount > 0) {
			blockMeanSqs.push(sumSq / sampleCount);
		}
	}

	return { blockMeanSqs, peakLinear };
}

function computeGatedMeanSquare(blockMeanSqs: number[]): number | null {
	let absSum = 0;
	let absCount = 0;
	for (const meanSq of blockMeanSqs) {
		if (meanSq >= LOUDNESS_ABSOLUTE_GATE_MEAN_SQ) {
			absSum += meanSq;
			absCount += 1;
		}
	}
	if (absCount === 0) return null;

	const relativeThreshold = (absSum / absCount) * LOUDNESS_RELATIVE_GATE_RATIO;
	let relSum = 0;
	let relCount = 0;
	for (const meanSq of blockMeanSqs) {
		if (meanSq >= LOUDNESS_ABSOLUTE_GATE_MEAN_SQ && meanSq >= relativeThreshold) {
			relSum += meanSq;
			relCount += 1;
		}
	}
	return relCount > 0 ? relSum / relCount : absSum / absCount;
}

/**
 * Measures active-signal RMS loudness (gating out silent frames below -50 dBFS and
 * low-level room noise more than 10 dB below active speech) and computes a bounded
 * makeup gain toward -16 dBFS. Pure silence returns unity gain so noise is never boosted.
 */
export function measureAudioBufferLoudness(
	buffer: AudioBuffer | null | undefined,
): AudioLoudnessAnalysis {
	const channels = extractReadableChannels(buffer);
	if (channels.length === 0) {
		return NEUTRAL_LOUDNESS;
	}
	const sampleRate =
		typeof buffer?.sampleRate === "number" &&
		Number.isFinite(buffer.sampleRate) &&
		buffer.sampleRate > 0
			? buffer.sampleRate
			: OFFLINE_AUDIO_SAMPLE_RATE;
	const blockFrames = Math.max(1, Math.round(sampleRate * LOUDNESS_FRAME_DURATION_SEC));
	const { blockMeanSqs, peakLinear } = measureBlockEnergies(channels, blockFrames);
	const gatedMeanSq = computeGatedMeanSquare(blockMeanSqs);
	if (gatedMeanSq === null || gatedMeanSq <= 0) {
		return {
			activeRmsDbfs: Number.NEGATIVE_INFINITY,
			peakLinear,
			makeupGain: 1,
			isSilent: true,
		};
	}

	const activeRmsDbfs = 10 * Math.log10(gatedMeanSq);
	const rawGainDb = AUDIO_NORMALIZE_TARGET_DBFS - activeRmsDbfs;
	const boundedGainDb = Math.max(
		AUDIO_NORMALIZE_MIN_GAIN_DB,
		Math.min(AUDIO_NORMALIZE_MAX_GAIN_DB, rawGainDb),
	);
	return {
		activeRmsDbfs,
		peakLinear,
		makeupGain: 10 ** (boundedGainDb / 20),
		isSilent: false,
	};
}

export function softLimitSample(
	sample: number,
	threshold = OFFLINE_MIX_SOFT_LIMITER_THRESHOLD,
	ceiling = OFFLINE_MIX_SOFT_LIMITER_CEILING,
): number {
	const magnitude = Math.abs(sample);
	if (magnitude <= threshold) {
		return sample;
	}

	const sign = sample < 0 ? -1 : 1;
	const kneeRange = Math.max(0.001, ceiling - threshold);
	const limitedMagnitude = threshold + kneeRange * Math.tanh((magnitude - threshold) / kneeRange);
	return sign * Math.min(ceiling, limitedMagnitude);
}

function softLimitBufferPeaksInPlace(
	buffer: AudioBuffer,
	threshold: number,
	ceiling: number,
): boolean {
	let changed = false;
	for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
		const data = buffer.getChannelData(channel);
		for (let index = 0; index < data.length; index += 1) {
			const sample = data[index];
			if (!Number.isFinite(sample)) {
				data[index] = 0;
				changed = true;
				continue;
			}

			const limited = softLimitSample(sample, threshold, ceiling);
			if (limited !== sample) {
				data[index] = limited;
				changed = true;
			}
		}
	}
	return changed;
}

export function softLimitOfflineMixPeaksInPlace(buffer: AudioBuffer): boolean {
	return softLimitBufferPeaksInPlace(
		buffer,
		OFFLINE_MIX_SOFT_LIMITER_THRESHOLD,
		OFFLINE_MIX_SOFT_LIMITER_CEILING,
	);
}

/** Soft-limits peaks of normalized mixes so samples stay under the -1 dBFS ceiling. */
export function softLimitNormalizedPeaksInPlace(buffer: AudioBuffer): boolean {
	return softLimitBufferPeaksInPlace(
		buffer,
		NORMALIZED_SOFT_LIMITER_THRESHOLD,
		AUDIO_NORMALIZE_PEAK_CEILING_LINEAR,
	);
}

function clampMakeupGain(measuredMakeupGain: number | undefined): number {
	if (typeof measuredMakeupGain !== "number" || !Number.isFinite(measuredMakeupGain)) {
		return 1;
	}
	return Math.max(
		AUDIO_NORMALIZE_MIN_GAIN,
		Math.min(AUDIO_NORMALIZE_MAX_GAIN, measuredMakeupGain),
	);
}

export function resolveSourceTrackGain(
	sourceAudioTrackSettings: SourceAudioTrackSettings | undefined,
	trackId: "mic" | "system" | "mixed",
	measuredMakeupGain = 1,
) {
	const settings = sourceAudioTrackSettings?.[trackId];
	if (!settings) {
		return 1;
	}
	const volume = Number.isFinite(settings.volume) ? Math.max(0, Math.min(1, settings.volume)) : 1;
	const normalizeGain = settings.normalize ? clampMakeupGain(measuredMakeupGain) : 1;
	return Math.max(0, Math.min(AUDIO_NORMALIZE_MAX_GAIN, volume * normalizeGain));
}

/** Resolves effective linear gain for an added AudioRegion without clamping normalized boost to 1.0. */
export function resolveAudioRegionGain(
	region: Pick<AudioRegion, "volume" | "normalize">,
	measuredMakeupGain = 1,
): number {
	const volume = Number.isFinite(region.volume) ? Math.max(0, Math.min(1, region.volume)) : 1;
	const normalizeGain = region.normalize ? clampMakeupGain(measuredMakeupGain) : 1;
	return Math.max(0, Math.min(AUDIO_NORMALIZE_MAX_GAIN, volume * normalizeGain));
}

export function getSourceTrackIdFromPath(audioPath: string): SourceTrackId {
	const normalized = audioPath.toLowerCase();
	const filename = normalized.split("/").pop() ?? normalized;
	// Check for common patterns like .mic., -mic., mic.mp4, etc.
	if (
		normalized.includes(".mic.") ||
		normalized.includes("-mic.") ||
		normalized.includes("_mic_") ||
		normalized.includes("/mic.") ||
		normalized.includes(String.raw`\mic.`) ||
		/(?:^|[._-])mic\.(?:mp4|m4a|wav)$/.test(filename)
	) {
		return "mic";
	}
	if (
		normalized.includes(".system.") ||
		normalized.includes("-system.") ||
		normalized.includes("_system_") ||
		normalized.includes("/system.") ||
		normalized.includes(String.raw`\system.`) ||
		/(?:^|[._-])system\.(?:mp4|m4a|wav)$/.test(filename)
	) {
		return "system";
	}
	return "mixed";
}

export function isWavAudioPath(audioPath: string | null | undefined): boolean {
	if (!audioPath) return false;
	const normalized = audioPath.toLowerCase().trim();
	if (normalized.endsWith(".wav")) return true;
	try {
		const parsedUrl = new URL(audioPath, "http://localhost");
		const pathParam = parsedUrl.searchParams.get("path");
		if (pathParam?.toLowerCase().trim().endsWith(".wav")) return true;
		return parsedUrl.pathname.toLowerCase().endsWith(".wav");
	} catch {
		return normalized.split("?")[0].endsWith(".wav");
	}
}

export function hasNonDefaultSourceTrackSettings(
	sourceAudioTrackSettings?: SourceAudioTrackSettings,
) {
	if (!sourceAudioTrackSettings) {
		return false;
	}
	return Object.values(sourceAudioTrackSettings).some(
		(settings) =>
			Math.abs((settings?.volume ?? 1) - 1) > 0.0005 || Boolean(settings?.normalize),
	);
}

export interface TimelineSlice {
	outputStartMs?: number;
	sourceStartMs: number;
	sourceEndMs: number;
	speed: number;
}

export interface PreparedOfflineRender {
	usesClipTimeline?: boolean;
	mainBufferEntry: { buffer: AudioBuffer; gain: number } | null;
	companionEntries: Array<{ buffer: AudioBuffer; startDelaySec: number; gain: number }>;
	regionEntries: Array<{ buffer: AudioBuffer; region: AudioRegion; gain?: number }>;
	mutedSourceOutputRangesSec: Array<{ startSec: number; endSec: number }>;
	hasNormalizedAudio?: boolean;
	slices: TimelineSlice[];
	outputDurationMs: number;
	numChannels: number;
}

export async function isAacAudioEncodingSupported(
	sampleRate = 48_000,
	numberOfChannels = 2,
): Promise<boolean> {
	try {
		const support = await AudioEncoder.isConfigSupported({
			codec: MP4_AUDIO_CODEC,
			sampleRate,
			numberOfChannels,
			bitrate: AUDIO_BITRATE,
		});
		return support.supported === true;
	} catch {
		return false;
	}
}

export type TrimLikeRegion = TrimRegion | ClipRegion;

/** Whether `timestampMs` falls inside one of the trims. */
export function isInTrimRegion(timestampMs: number, trims: TrimLikeRegion[]) {
	return trims.some((trim) => timestampMs >= trim.startMs && timestampMs < trim.endMs);
}

/** How much of the timeline the trims before `timestampMs` remove. */
export function computeTrimOffset(timestampMs: number, trims: TrimLikeRegion[]) {
	let offset = 0;
	for (const trim of trims) {
		if (trim.endMs <= timestampMs) {
			offset += trim.endMs - trim.startMs;
		}
	}
	return offset;
}

/** The edits and audio sources of an audio export; every field is optional. */
export interface AudioExportEdits {
	trimRegions?: TrimLikeRegion[];
	speedRegions?: SpeedRegion[];
	audioRegions?: AudioRegion[];
	sourceAudioFallbackPaths?: string[];
	sourceAudioFallbackStartDelayMsByPath?: Record<string, number>;
	sourceAudioTrackSettings?: SourceAudioTrackSettings;
	clipRegions?: ClipRegion[];
}

/** `AudioExportEdits` ready for the offline render: region lists sorted, paths filtered. */
export interface OfflineAudioSources extends AudioExportEdits {
	trimRegions: TrimLikeRegion[];
	speedRegions: SpeedRegion[];
	audioRegions: AudioRegion[];
	sourceAudioFallbackPaths: string[];
}
