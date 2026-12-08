import { buildResolvedAudioPlan } from "@/lib/exporter/audioRoutingEngine";
import { estimateCompanionAudioStartDelaySeconds } from "@/lib/mediaTiming";
import {
	AUDIO_NORMALIZE_MAX_GAIN,
	type AudioRegion,
	type SourceAudioTrackSettings,
} from "@/lib/scene/model/audioTypes";
import type { ClipRegion } from "@/lib/scene/model/clips";
import {
	getClipSourceEndMs,
	getClipSourceStartMs,
	getTimelineDurationMs,
} from "@/lib/scene/model/clips";
import {
	getSourceTrackIdFromPath,
	measureAudioBufferLoudness,
	OFFLINE_AUDIO_SAMPLE_RATE,
	OFFLINE_CHUNK_DURATION_SEC,
	type OfflineAudioSources,
	type PreparedOfflineRender,
	resolveAudioRegionGain,
	resolveSourceTrackGain,
	softLimitNormalizedPeaksInPlace,
	softLimitOfflineMixPeaksInPlace,
	type TimelineSlice,
} from "../audioProcessorShared";
import type { AudioDecodeSource } from "./audioDecodeSource";
import type { AudioExportJob } from "./audioExportJob";
import {
	buildTimelineSlices,
	scheduleBufferThroughTimeline,
	scheduleRegionForChunk,
	sourceTimeToOutputTime,
} from "./timelineScheduler";
import { audioBufferToPcmParts, createWavHeader } from "./wavFile";

/** The embedded track's gain: the mixed track's settings, else the system track's, else 1. */
function resolveEmbeddedGain(settings: SourceAudioTrackSettings | undefined): number {
	let gain = 1;
	if (settings?.mixed) gain = resolveSourceTrackGain(settings, "mixed");
	else if (settings?.system) gain = resolveSourceTrackGain(settings, "system");
	return Math.max(0, Math.min(AUDIO_NORMALIZE_MAX_GAIN, gain));
}

function resolveBufferNormalizeMakeupGain(buffer: AudioBuffer, normalize?: boolean): number {
	return normalize ? measureAudioBufferLoudness(buffer).makeupGain : 1;
}

function resolveMainTrackId(settings: SourceAudioTrackSettings | undefined): "mixed" | "system" {
	return settings?.mixed || !settings?.system ? "mixed" : "system";
}

function hasAnyNormalizedAudio(
	sourceAudioTrackSettings: SourceAudioTrackSettings | undefined,
	mainTrackId: "mixed" | "system",
	playbackPaths: string[],
	audioRegions: AudioRegion[],
): boolean {
	if (sourceAudioTrackSettings?.[mainTrackId]?.normalize) return true;
	if (
		playbackPaths.some((audioPath) =>
			Boolean(sourceAudioTrackSettings?.[getSourceTrackIdFromPath(audioPath)]?.normalize),
		)
	) {
		return true;
	}
	return audioRegions.some((region) => Boolean(region.normalize));
}

/** One timeline slice per clip, at the clip's place on the output timeline. */
function getClipTimelineSlices(clipRegions: ClipRegion[]): TimelineSlice[] {
	return clipRegions.map((clip) => ({
		sourceStartMs: getClipSourceStartMs(clip),
		sourceEndMs: getClipSourceEndMs(clip),
		speed: clip.speed,
		outputStartMs: clip.startMs,
	}));
}

/** The output time ranges of muted clips, in seconds. */
function getMutedClipOutputRangesSec(
	clipRegions: ClipRegion[] | undefined,
): Array<{ startSec: number; endSec: number }> {
	return (clipRegions ?? [])
		.filter(
			(clip) =>
				Boolean(clip.muted) &&
				Number.isFinite(clip.startMs) &&
				Number.isFinite(clip.endMs) &&
				clip.endMs > clip.startMs,
		)
		.map((clip) => ({
			startSec: Math.max(0, clip.startMs / 1000),
			endSec: Math.max(0, clip.endMs / 1000),
		}));
}

function computeOutputDurationMs(
	slices: TimelineSlice[],
	sourceDurationMs: number,
	regionEntries: PreparedOfflineRender["regionEntries"],
	clipRegions: ClipRegion[] | undefined,
): number {
	let outputDurationMs = 0;
	for (const slice of slices) {
		outputDurationMs += (slice.sourceEndMs - slice.sourceStartMs) / slice.speed;
	}
	if (clipRegions) outputDurationMs = getTimelineDurationMs(clipRegions, sourceDurationMs);

	// Extend for audio regions that might exceed the video timeline
	for (const { region } of regionEntries) {
		const regionEndOutput = clipRegions
			? region.endMs
			: sourceTimeToOutputTime(region.endMs, slices);
		outputDurationMs = Math.max(outputDurationMs, regionEndOutput);
	}
	return outputDurationMs;
}

/**
 * The offline mix: every audio source of the export placed on the output timeline and
 * rendered with OfflineAudioContext (as fast as the CPU allows, not in real time), in
 * OFFLINE_CHUNK_DURATION_SEC chunks so memory stays bounded.
 */
export class OfflineAudioMixer {
	constructor(
		private readonly job: AudioExportJob,
		private readonly source: AudioDecodeSource,
	) {}

	/**
	 * Decodes every source (embedded audio, companion tracks, audio regions) and lays out the
	 * output timeline the chunks are rendered on.
	 */
	async prepareOfflineRender(
		videoUrl: string,
		sources: OfflineAudioSources,
	): Promise<PreparedOfflineRender> {
		const { trimRegions, speedRegions, audioRegions, sourceAudioTrackSettings, clipRegions } =
			sources;
		if (this.job.cancelled) throw new Error("Export cancelled");
		this.job.onProgress?.(0);

		const resolvedPlan = buildResolvedAudioPlan({
			videoResource: videoUrl,
			sourceAudioFallbackPaths: sources.sourceAudioFallbackPaths,
			audioRegions,
			sourceTrackGainById: {
				mic: resolveSourceTrackGain(sourceAudioTrackSettings, "mic"),
				system: resolveSourceTrackGain(sourceAudioTrackSettings, "system"),
				mixed: resolveSourceTrackGain(sourceAudioTrackSettings, "mixed"),
			},
			embeddedGain: resolveEmbeddedGain(sourceAudioTrackSettings),
		});

		// Decode embedded source audio separately from companion sidecars.
		const mainTrackId = resolveMainTrackId(sourceAudioTrackSettings);
		const mainBufferEntry = resolvedPlan.includeEmbeddedInExport
			? await this.decodeMainBufferEntry(videoUrl, sourceAudioTrackSettings, mainTrackId)
			: null;
		const mainBuffer = mainBufferEntry?.buffer ?? null;
		if (this.job.cancelled) throw new Error("Export cancelled");

		// Decode companion / sidecar audio files
		const companionEntries = await this.decodeCompanionEntries(
			videoUrl,
			mainBuffer,
			resolvedPlan.playbackPaths,
			sources,
		);
		if (this.job.cancelled) throw new Error("Export cancelled");

		// Decode audio region overlay files
		const regionEntries = await this.decodeRegionEntries(audioRegions);

		this.job.onProgress?.(0.2);

		// Determine source duration for timeline calculation
		const primaryBuffer = mainBufferEntry?.buffer ?? companionEntries[0]?.buffer ?? null;
		if (!primaryBuffer && regionEntries.length === 0) {
			throw new Error("No decodable audio sources found");
		}

		const sourceDurationSec = await this.resolveSourceDurationSec(
			videoUrl,
			mainBufferEntry?.buffer ?? null,
			resolvedPlan.playbackPaths.length > 0 || regionEntries.length > 0,
			primaryBuffer,
		);
		const sourceDurationMs = sourceDurationSec * 1000;

		// Build timeline slices (non-trimmed segments with speed info)
		const slices = clipRegions
			? getClipTimelineSlices(clipRegions)
			: buildTimelineSlices(sourceDurationMs, trimRegions, speedRegions);

		const outputDurationMs = computeOutputDurationMs(
			slices,
			sourceDurationMs,
			regionEntries,
			clipRegions,
		);

		const numChannels = Math.min(primaryBuffer?.numberOfChannels ?? 2, 2);
		const mutedSourceOutputRangesSec = getMutedClipOutputRangesSec(clipRegions);
		const hasNormalizedAudio = hasAnyNormalizedAudio(
			sourceAudioTrackSettings,
			mainTrackId,
			resolvedPlan.playbackPaths,
			audioRegions,
		);

		return {
			usesClipTimeline: clipRegions !== undefined,
			mainBufferEntry,
			companionEntries,
			regionEntries,
			mutedSourceOutputRangesSec,
			hasNormalizedAudio,
			slices,
			outputDurationMs,
			numChannels,
		};
	}

	private async decodeMainBufferEntry(
		videoUrl: string,
		sourceAudioTrackSettings: SourceAudioTrackSettings | undefined,
		mainTrackId: "mixed" | "system",
	): Promise<PreparedOfflineRender["mainBufferEntry"]> {
		const buffer = await this.source.decodeAudioFromUrl(videoUrl);
		if (!buffer) return null;
		const makeupGain = resolveBufferNormalizeMakeupGain(
			buffer,
			sourceAudioTrackSettings?.[mainTrackId]?.normalize,
		);
		return {
			buffer,
			gain: resolveSourceTrackGain(sourceAudioTrackSettings, mainTrackId, makeupGain),
		};
	}

	private async decodeCompanionEntries(
		videoUrl: string,
		mainBuffer: AudioBuffer | null,
		playbackPaths: string[],
		sources: OfflineAudioSources,
	): Promise<PreparedOfflineRender["companionEntries"]> {
		const companionEntries: PreparedOfflineRender["companionEntries"] = [];
		const refDuration =
			mainBuffer?.duration ??
			(playbackPaths.length > 0 ? await this.source.getMediaDurationSec(videoUrl) : 0);
		for (const audioPath of playbackPaths) {
			if (this.job.cancelled) throw new Error("Export cancelled");
			const buffer = await this.source.decodeAudioFromUrl(audioPath);
			if (!buffer) continue;

			const trackId = getSourceTrackIdFromPath(audioPath);
			const makeupGain = resolveBufferNormalizeMakeupGain(
				buffer,
				sources.sourceAudioTrackSettings?.[trackId]?.normalize,
			);
			companionEntries.push({
				buffer,
				gain: resolveSourceTrackGain(sources.sourceAudioTrackSettings, trackId, makeupGain),
				startDelaySec: estimateCompanionAudioStartDelaySeconds(
					refDuration,
					buffer.duration,
					sources.sourceAudioFallbackStartDelayMsByPath?.[audioPath],
				),
			});
		}
		return companionEntries;
	}

	private async decodeRegionEntries(
		audioRegions: AudioRegion[],
	): Promise<PreparedOfflineRender["regionEntries"]> {
		const regionEntries: PreparedOfflineRender["regionEntries"] = [];
		for (const region of audioRegions) {
			if (this.job.cancelled) throw new Error("Export cancelled");
			const buffer = await this.source.decodeAudioFromUrl(region.audioPath);
			if (!buffer) continue;
			const makeupGain = resolveBufferNormalizeMakeupGain(buffer, region.normalize);
			regionEntries.push({
				buffer,
				region,
				gain: resolveAudioRegionGain(region, makeupGain),
			});
		}
		return regionEntries;
	}

	private async resolveSourceDurationSec(
		videoUrl: string,
		mainBuffer: AudioBuffer | null,
		needsMediaDuration: boolean,
		primaryBuffer: AudioBuffer | null,
	): Promise<number> {
		if (mainBuffer) return mainBuffer.duration;
		if (needsMediaDuration) return this.source.getMediaDurationSec(videoUrl);
		return primaryBuffer?.duration ?? 0;
	}

	// Render timeline to a WAV blob for the native/FFmpeg export path.
	// Processes in chunks to avoid holding the entire output in memory.
	async renderToWavBlobChunked(prepared: PreparedOfflineRender): Promise<Blob> {
		const totalOutputSec = Math.max(prepared.outputDurationMs / 1000, 0.01);
		const totalFrames = Math.ceil(totalOutputSec * OFFLINE_AUDIO_SAMPLE_RATE);
		const numChannels = prepared.numChannels;

		const header = createWavHeader(OFFLINE_AUDIO_SAMPLE_RATE, numChannels, totalFrames);
		const pcmParts: ArrayBuffer[] = [header];

		await this.renderChunked(prepared, totalOutputSec, async (rendered) => {
			pcmParts.push(...audioBufferToPcmParts(rendered));
		});
		if (this.job.cancelled) throw new Error("Export cancelled");

		return new Blob(pcmParts, { type: "audio/wav" });
	}

	// Shared chunked rendering loop. Processes the timeline in
	// OFFLINE_CHUNK_DURATION_SEC segments, calling onChunk for each rendered buffer.
	async renderChunked(
		prepared: PreparedOfflineRender,
		totalOutputSec: number,
		onChunk: (rendered: AudioBuffer, outputOffsetSec: number) => Promise<void>,
	): Promise<void> {
		const { slices, numChannels } = prepared;
		let outputOffsetSec = 0;
		const chunkCount = Math.ceil(totalOutputSec / OFFLINE_CHUNK_DURATION_SEC);

		for (let i = 0; i < chunkCount && !this.job.cancelled; i++) {
			const chunkSec = Math.min(OFFLINE_CHUNK_DURATION_SEC, totalOutputSec - outputOffsetSec);
			const chunkFrames = Math.ceil(chunkSec * OFFLINE_AUDIO_SAMPLE_RATE);

			const offlineCtx = new OfflineAudioContext(
				numChannels,
				chunkFrames,
				OFFLINE_AUDIO_SAMPLE_RATE,
			);

			// Schedule main audio
			if (prepared.mainBufferEntry) {
				scheduleBufferThroughTimeline(
					offlineCtx,
					prepared.mainBufferEntry,
					slices,
					outputOffsetSec,
					chunkSec,
					prepared.mutedSourceOutputRangesSec,
				);
			}

			// Schedule companion/sidecar audio
			for (const entry of prepared.companionEntries) {
				scheduleBufferThroughTimeline(
					offlineCtx,
					entry,
					slices,
					outputOffsetSec,
					chunkSec,
					prepared.mutedSourceOutputRangesSec,
				);
			}

			// Schedule audio region overlays
			for (const { buffer, region, gain } of prepared.regionEntries) {
				scheduleRegionForChunk(
					offlineCtx,
					buffer,
					region,
					slices,
					outputOffsetSec,
					chunkSec,
					prepared.usesClipTimeline,
					gain,
				);
			}

			const rendered = await offlineCtx.startRendering();
			if (this.job.cancelled) break;
			if (prepared.hasNormalizedAudio) {
				softLimitNormalizedPeaksInPlace(rendered);
			} else {
				softLimitOfflineMixPeaksInPlace(rendered);
			}

			await onChunk(rendered, outputOffsetSec);

			outputOffsetSec += chunkSec;
			this.job.onProgress?.(0.3 + (outputOffsetSec / totalOutputSec) * 0.7);
		}
	}
}
