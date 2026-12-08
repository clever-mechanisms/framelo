import {
	AUDIO_NORMALIZE_MAX_GAIN,
	type AudioRegion,
	computeAudioFadeEnvelope,
	resolveEffectiveAudioFadeMs,
} from "@/lib/scene/model/audioTypes";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import {
	isInTrimRegion,
	measureAudioBufferLoudness,
	resolveAudioRegionGain,
	type TimelineSlice,
	type TrimLikeRegion,
} from "../audioProcessorShared";
import { stretchAudioBuffer } from "./wsolaStretch";

// Places audio on the export's output timeline: the source timeline cut into slices (trims
// removed, speed regions stretched without changing pitch), scheduled into an offline
// AudioContext one render chunk at a time.

/** An audio buffer scheduled through the timeline: delayed by `startDelaySec`, scaled by `gain`. */
export interface TimelineAudioEntry {
	buffer: AudioBuffer;
	/** Defaults to 1. */
	gain?: number;
	/** Defaults to 0. */
	startDelaySec?: number;
}

/** The part of a slice that falls in a render chunk (see `resolveSliceChunkWindow`). */
interface SliceChunkWindow {
	bufferStartSec: number;
	sourceDurationSec: number;
	localOutputStartSec: number;
}

function addRegionBoundaries(
	boundaries: Set<number>,
	regions: ReadonlyArray<{ startMs: number; endMs: number }>,
	sourceDurationMs: number,
): void {
	for (const region of regions) {
		if (region.startMs >= 0 && region.startMs <= sourceDurationMs)
			boundaries.add(region.startMs);
		if (region.endMs >= 0 && region.endMs <= sourceDurationMs) boundaries.add(region.endMs);
	}
}

/**
 * Where `slice` reads from a buffer that starts `sourceStartDelaySec` into the source, clipped
 * to the buffer and to the chunk window, written into `out`. False when nothing of the slice
 * is left to schedule in this chunk.
 */
function resolveSliceChunkWindow(
	slice: TimelineSlice,
	bufferDurationSec: number,
	sourceStartDelaySec: number,
	outputOffsetSec: number,
	chunkOutputStartSec: number,
	chunkDurationSec: number,
	out: SliceChunkWindow,
): boolean {
	const sliceSourceDurationSec = (slice.sourceEndMs - slice.sourceStartMs) / 1000;
	// Where in the buffer does this slice read from?
	const bufferOffsetSec = slice.sourceStartMs / 1000 - sourceStartDelaySec;

	// Skip if slice doesn't overlap with the buffer at all
	if (bufferOffsetSec + sliceSourceDurationSec <= 0 || bufferOffsetSec >= bufferDurationSec) {
		return false;
	}

	// Clamp to buffer bounds
	let effectiveBufferStartSec = Math.max(0, bufferOffsetSec);
	const trimmedFromStartSec = effectiveBufferStartSec - bufferOffsetSec;
	let effectiveSourceDurationSec = Math.min(
		sliceSourceDurationSec - trimmedFromStartSec,
		bufferDurationSec - effectiveBufferStartSec,
	);

	if (effectiveSourceDurationSec <= 0.001) return false;

	// Calculate output position (global then chunk-local)
	let localOutputStartSec =
		outputOffsetSec + trimmedFromStartSec / slice.speed - chunkOutputStartSec;
	const localOutputEndSec = localOutputStartSec + effectiveSourceDurationSec / slice.speed;

	// Skip if entirely outside chunk window
	if (localOutputEndSec <= 0 || localOutputStartSec >= chunkDurationSec) return false;

	// Clip to chunk start
	if (localOutputStartSec < 0) {
		const skipOutputSec = -localOutputStartSec;
		const skipSourceSec = skipOutputSec * slice.speed;
		effectiveBufferStartSec += skipSourceSec;
		effectiveSourceDurationSec -= skipSourceSec;
		localOutputStartSec = 0;
	}

	// Clip to chunk end
	if (localOutputEndSec > chunkDurationSec) {
		const excessOutputSec = localOutputEndSec - chunkDurationSec;
		effectiveSourceDurationSec -= excessOutputSec * slice.speed;
	}

	if (effectiveSourceDurationSec <= 0.001) return false;

	out.bufferStartSec = effectiveBufferStartSec;
	out.sourceDurationSec = effectiveSourceDurationSec;
	out.localOutputStartSec = localOutputStartSec;
	return true;
}

/** Removes the muted output ranges from `audibleRanges`, splitting ranges they cut in two. */
function subtractMutedRanges(
	audibleRanges: Array<{ startSec: number; endSec: number }>,
	mutedOutputRangesSec: ReadonlyArray<{ startSec: number; endSec: number }>,
): void {
	for (const mutedRange of mutedOutputRangesSec) {
		for (let rangeIndex = audibleRanges.length - 1; rangeIndex >= 0; rangeIndex -= 1) {
			const current = audibleRanges[rangeIndex];
			const overlapStart = Math.max(current.startSec, mutedRange.startSec);
			const overlapEnd = Math.min(current.endSec, mutedRange.endSec);
			if (overlapEnd <= overlapStart) {
				continue;
			}
			audibleRanges.splice(rangeIndex, 1);
			if (current.startSec < overlapStart) {
				audibleRanges.push({ startSec: current.startSec, endSec: overlapStart });
			}
			if (overlapEnd < current.endSec) {
				audibleRanges.push({ startSec: overlapEnd, endSec: current.endSec });
			}
		}
	}
}

/**
 * Non-overlapping slices of the source timeline without the trimmed parts, each tagged with
 * its playback speed.
 */
export function buildTimelineSlices(
	sourceDurationMs: number,
	trimRegions: TrimLikeRegion[],
	speedRegions: SpeedRegion[],
): TimelineSlice[] {
	const boundaries = new Set<number>();
	boundaries.add(0);
	boundaries.add(sourceDurationMs);

	addRegionBoundaries(boundaries, trimRegions, sourceDurationMs);
	addRegionBoundaries(boundaries, speedRegions, sourceDurationMs);

	const sorted = [...boundaries].sort((a, b) => a - b);
	const slices: TimelineSlice[] = [];

	for (let i = 0; i < sorted.length - 1; i++) {
		const start = sorted[i];
		const end = sorted[i + 1];
		if (end - start < 0.001) continue;

		// Skip segments entirely inside a trim region
		const midpoint = (start + end) / 2;
		if (isInTrimRegion(midpoint, trimRegions)) continue;

		const speedRegion = speedRegions.find((s) => midpoint >= s.startMs && midpoint < s.endMs);

		slices.push({
			sourceStartMs: start,
			sourceEndMs: end,
			speed: speedRegion?.speed ?? 1,
		});
	}

	return slices;
}

// Map a source-timeline timestamp to the corresponding output-timeline timestamp.
export function sourceTimeToOutputTime(sourceMs: number, slices: TimelineSlice[]): number {
	let outputMs = 0;

	for (const slice of slices) {
		if (sourceMs <= slice.sourceStartMs) {
			return outputMs;
		}
		const sliceDurationMs = slice.sourceEndMs - slice.sourceStartMs;
		if (sourceMs >= slice.sourceEndMs) {
			outputMs += sliceDurationMs / slice.speed;
			continue;
		}
		// Source time falls within this slice
		outputMs += (sourceMs - slice.sourceStartMs) / slice.speed;
		return outputMs;
	}

	return outputMs;
}

// Schedule an AudioBuffer through the timeline slices in an OfflineAudioContext.
// Each non-trimmed segment creates an AudioBufferSourceNode with the appropriate
// playbackRate for speed regions. When chunkOutputStartSec/chunkDurationSec are
// provided, only sources overlapping the chunk window are scheduled.
export function scheduleBufferThroughTimeline(
	ctx: OfflineAudioContext,
	entry: TimelineAudioEntry,
	slices: TimelineSlice[],
	chunkOutputStartSec = 0,
	chunkDurationSec = Number.POSITIVE_INFINITY,
	mutedOutputRangesSec: Array<{ startSec: number; endSec: number }> = [],
): void {
	const { buffer } = entry;
	const sourceStartDelaySec = entry.startDelaySec ?? 0;
	const gain = entry.gain ?? 1;
	const window: SliceChunkWindow = {
		bufferStartSec: 0,
		sourceDurationSec: 0,
		localOutputStartSec: 0,
	};
	let outputOffsetSec = 0;

	for (const slice of slices) {
		const sliceSourceDurationSec = (slice.sourceEndMs - slice.sourceStartMs) / 1000;
		if (slice.outputStartMs !== undefined) outputOffsetSec = slice.outputStartMs / 1000;
		const sliceOutputDurationSec = sliceSourceDurationSec / slice.speed;

		if (
			resolveSliceChunkWindow(
				slice,
				buffer.duration,
				sourceStartDelaySec,
				outputOffsetSec,
				chunkOutputStartSec,
				chunkDurationSec,
				window,
			)
		) {
			scheduleSliceWindow(
				ctx,
				buffer,
				slice,
				gain,
				window,
				chunkOutputStartSec,
				mutedOutputRangesSec,
			);
		}

		outputOffsetSec += sliceOutputDurationSec;
	}
}

// Schedules the audible (not muted) parts of one slice's chunk window.
function scheduleSliceWindow(
	ctx: OfflineAudioContext,
	buffer: AudioBuffer,
	slice: TimelineSlice,
	gain: number,
	window: SliceChunkWindow,
	chunkOutputStartSec: number,
	mutedOutputRangesSec: Array<{ startSec: number; endSec: number }>,
): void {
	const { localOutputStartSec } = window;
	const audibleRanges: Array<{ startSec: number; endSec: number }> = [
		{
			startSec: localOutputStartSec + chunkOutputStartSec,
			endSec:
				localOutputStartSec + chunkOutputStartSec + window.sourceDurationSec / slice.speed,
		},
	];
	subtractMutedRanges(audibleRanges, mutedOutputRangesSec);

	for (const audibleRange of audibleRanges) {
		const audibleDurationSec = audibleRange.endSec - audibleRange.startSec;
		if (audibleDurationSec <= 0.001) {
			continue;
		}
		const source = ctx.createBufferSource();
		const gainNode = ctx.createGain();
		gainNode.gain.value = Math.max(0, Math.min(AUDIO_NORMALIZE_MAX_GAIN, gain));

		const sourceOffsetSec =
			window.bufferStartSec +
			(audibleRange.startSec - (localOutputStartSec + chunkOutputStartSec)) * slice.speed;
		const localStartSec = audibleRange.startSec - chunkOutputStartSec;
		const sourceDurationSec = audibleDurationSec * slice.speed;

		const stretchedBuffer = stretchAudioBuffer(
			buffer,
			slice.speed,
			sourceOffsetSec,
			sourceDurationSec,
			audibleDurationSec,
			ctx,
		);

		source.buffer = stretchedBuffer;
		source.playbackRate.value = 1;
		source.connect(gainNode);
		gainNode.connect(ctx.destination);

		source.start(localStartSec);
	}
}

/** Applies piecewise-linear fade-in / fade-out automation over the chunk slice of a region. */
function applyRegionFadeAutomation(
	gainParam: AudioParam,
	baseGain: number,
	totalRegionDurationSec: number,
	fadeInMs: number | undefined,
	fadeOutMs: number | undefined,
	bufferOffsetSec: number,
	localStartSec: number,
	durationSec: number,
): void {
	const totalDurationMs = totalRegionDurationSec * 1000;
	const { fadeInMs: effInMs, fadeOutMs: effOutMs } = resolveEffectiveAudioFadeMs(
		totalDurationMs,
		fadeInMs,
		fadeOutMs,
	);
	if (
		(effInMs <= 0 && effOutMs <= 0) ||
		typeof gainParam.setValueAtTime !== "function" ||
		typeof gainParam.linearRampToValueAtTime !== "function"
	) {
		gainParam.value = baseGain;
		return;
	}

	const sliceStartSec = bufferOffsetSec;
	const sliceEndSec = bufferOffsetSec + durationSec;
	const fadeInEndSec = effInMs / 1000;
	const fadeOutStartSec = totalRegionDurationSec - effOutMs / 1000;
	const breakpoints = [sliceStartSec];
	if (fadeInEndSec > sliceStartSec && fadeInEndSec < sliceEndSec) {
		breakpoints.push(fadeInEndSec);
	}
	if (
		fadeOutStartSec > sliceStartSec &&
		fadeOutStartSec < sliceEndSec &&
		Math.abs(fadeOutStartSec - fadeInEndSec) > 0.0001
	) {
		breakpoints.push(fadeOutStartSec);
	}
	breakpoints.push(sliceEndSec);

	const gainAt = (offsetSec: number) =>
		baseGain * computeAudioFadeEnvelope(offsetSec * 1000, totalDurationMs, effInMs, effOutMs);

	gainParam.setValueAtTime(gainAt(breakpoints[0]), localStartSec);
	for (let i = 1; i < breakpoints.length; i += 1) {
		const offsetSec = breakpoints[i];
		const ctxTimeSec = localStartSec + (offsetSec - sliceStartSec);
		gainParam.linearRampToValueAtTime(gainAt(offsetSec), ctxTimeSec);
	}
}

// Schedule an audio region overlay clipped to a specific chunk window.
export function scheduleRegionForChunk(
	ctx: OfflineAudioContext,
	buffer: AudioBuffer,
	region: AudioRegion,
	slices: TimelineSlice[],
	chunkOutputStartSec: number,
	chunkDurationSec: number,
	usesClipTimeline = false,
	resolvedGain?: number,
): void {
	const outputStartMs = usesClipTimeline
		? region.startMs
		: sourceTimeToOutputTime(region.startMs, slices);
	const outputEndMs = usesClipTimeline
		? region.endMs
		: sourceTimeToOutputTime(region.endMs, slices);

	let localStartSec = outputStartMs / 1000 - chunkOutputStartSec;
	let localEndSec = outputEndMs / 1000 - chunkOutputStartSec;

	// Skip if region doesn't overlap with this chunk
	if (localEndSec <= 0 || localStartSec >= chunkDurationSec) return;

	// Clip to chunk bounds
	let bufferOffsetSec = 0;
	if (localStartSec < 0) {
		bufferOffsetSec = -localStartSec;
		localStartSec = 0;
	}
	if (localEndSec > chunkDurationSec) {
		localEndSec = chunkDurationSec;
	}

	const duration = Math.min(localEndSec - localStartSec, buffer.duration - bufferOffsetSec);
	if (duration <= 0.001) return;

	const baseGain =
		typeof resolvedGain === "number" && Number.isFinite(resolvedGain)
			? Math.max(0, Math.min(AUDIO_NORMALIZE_MAX_GAIN, resolvedGain))
			: resolveAudioRegionGain(
					region,
					region.normalize ? measureAudioBufferLoudness(buffer).makeupGain : 1,
				);
	const totalRegionDurationSec = Math.min(
		Math.max(0, (outputEndMs - outputStartMs) / 1000),
		buffer.duration,
	);
	const gainNode = ctx.createGain();
	applyRegionFadeAutomation(
		gainNode.gain,
		baseGain,
		totalRegionDurationSec,
		region.fadeInMs,
		region.fadeOutMs,
		bufferOffsetSec,
		localStartSec,
		duration,
	);
	gainNode.connect(ctx.destination);

	const source = ctx.createBufferSource();
	source.buffer = buffer;
	source.connect(gainNode);
	source.start(localStartSec, bufferOffsetSec, duration);
}
