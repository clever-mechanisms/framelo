import type { WebDemuxer } from "web-demuxer";
import {
	type AudioExportEdits,
	hasNonDefaultSourceTrackSettings,
	isWavAudioPath,
	MIN_SPEED_REGION_DELTA_MS,
	type OfflineAudioSources,
} from "../audioProcessorShared";
import { requiresClipTimelineRendering } from "../clipTimeline";
import type { VideoMuxer } from "../muxer";
import {
	resolveSourceTrackRoutingPolicy,
	type SourceTrackRoutingPolicy,
} from "../sourceTrackRoutingPolicy";
import { AacTranscoder } from "./aacTranscoder";
import { AudioDecodeSource } from "./audioDecodeSource";
import type { AudioExportJob } from "./audioExportJob";
import { OfflineAudioMixer } from "./offlineMixer";

// The audio export's two entry points: `muxExportAudio` writes the AAC track into the
// WebCodecs muxer, `renderEditedAudioTrack` renders the edited mix as WAV for an FFmpeg mux.
// Both compose the decode source, the offline mixer and the AAC transcoder for one job.

/** The parts one audio export works with. */
interface AudioExportParts {
	job: AudioExportJob;
	source: AudioDecodeSource;
	mixer: OfflineAudioMixer;
	transcoder: AacTranscoder;
}

function createParts(job: AudioExportJob): AudioExportParts {
	const source = new AudioDecodeSource(job);
	return {
		job,
		source,
		mixer: new OfflineAudioMixer(job, source),
		transcoder: new AacTranscoder(job),
	};
}

/** Sorts the region lists by start and drops speed regions too short to matter and blank paths. */
function sortAudioExportEdits(edits: AudioExportEdits): OfflineAudioSources {
	const { trimRegions, speedRegions, audioRegions, sourceAudioFallbackPaths } = edits;
	return {
		trimRegions: trimRegions ? [...trimRegions].sort((a, b) => a.startMs - b.startMs) : [],
		speedRegions: speedRegions
			? [...speedRegions]
					.filter((region) => region.endMs - region.startMs > MIN_SPEED_REGION_DELTA_MS)
					.sort((a, b) => a.startMs - b.startMs)
			: [],
		audioRegions: audioRegions ? [...audioRegions].sort((a, b) => a.startMs - b.startMs) : [],
		sourceAudioFallbackPaths: sourceAudioFallbackPaths
			? sourceAudioFallbackPaths.filter(
					(audioPath) => typeof audioPath === "string" && audioPath.trim().length > 0,
				)
			: [],
		sourceAudioFallbackStartDelayMsByPath: edits.sourceAudioFallbackStartDelayMsByPath,
		sourceAudioTrackSettings: edits.sourceAudioTrackSettings,
		clipRegions: edits.clipRegions,
	};
}

/** Whether the source audio needs mixing (several tracks, delayed or WAV sidecars). */
function needsSourceAudioMixing(
	routingPolicy: SourceTrackRoutingPolicy,
	startDelayMsByPath: Record<string, number> | undefined,
): boolean {
	const { playbackPaths } = routingPolicy;
	const requiresLegacyMacMicSidecarMix =
		routingPolicy.includeEmbeddedInExport &&
		!routingPolicy.hasEmbeddedSourceAudio &&
		playbackPaths.length === 1 &&
		playbackPaths[0]?.toLowerCase().endsWith(".mic.m4a") === true;
	const hasTimedCompanionAudio = playbackPaths.some(
		(audioPath) => (startDelayMsByPath?.[audioPath] ?? 0) > 0,
	);
	const hasWavCompanionAudio = playbackPaths.some(isWavAudioPath);
	return (
		playbackPaths.length > 1 ||
		(routingPolicy.hasEmbeddedSourceAudio && playbackPaths.length > 0) ||
		requiresLegacyMacMicSidecarMix ||
		hasTimedCompanionAudio ||
		hasWavCompanionAudio
	);
}

/** Whether the audio must go through the offline AudioContext render (any edit or mix). */
function needsOfflineAudioRender(
	sources: OfflineAudioSources,
	routingPolicy: SourceTrackRoutingPolicy,
): boolean {
	const { clipRegions } = sources;
	return (
		requiresClipTimelineRendering(clipRegions) ||
		sources.speedRegions.length > 0 ||
		sources.audioRegions.length > 0 ||
		needsSourceAudioMixing(routingPolicy, sources.sourceAudioFallbackStartDelayMsByPath) ||
		hasNonDefaultSourceTrackSettings(sources.sourceAudioTrackSettings) ||
		(clipRegions ?? []).some((clip) => Boolean(clip.muted))
	);
}

/** Renders the offline mix of `sources` and encodes it into the muxer. */
async function renderAndMuxOfflineAudio(
	parts: AudioExportParts,
	videoUrl: string,
	sources: OfflineAudioSources,
	muxer: VideoMuxer,
): Promise<void> {
	const prepared = await parts.mixer.prepareOfflineRender(videoUrl, sources);
	if (parts.job.cancelled) return;
	await parts.transcoder.renderAndEncodeChunked(parts.mixer, prepared, muxer);
}

async function processSingleSidecarAudio(
	parts: AudioExportParts,
	videoUrl: string,
	sources: OfflineAudioSources,
	playbackPaths: string[],
	muxer: VideoMuxer,
): Promise<void> {
	const { job } = parts;
	const sidecarDemuxer = await parts.source.loadAudioFileDemuxer(playbackPaths[0]);
	if (sidecarDemuxer) {
		try {
			const wroteAudio = await parts.transcoder.processTrimOnlyAudio(
				sidecarDemuxer,
				muxer,
				sources.trimRegions,
			);
			if (wroteAudio || job.cancelled) return;
		} finally {
			try {
				sidecarDemuxer.destroy();
			} catch {
				/* cleanup */
			}
		}
	}
	if (job.cancelled) return;
	// Retry only when the fast path completed without writing audio. Write and
	// codec errors still propagate, so a partial track is never rendered again.
	console.warn("[AudioProcessor] Fast sidecar demux failed, falling back to offline rendering");
	await renderAndMuxOfflineAudio(
		parts,
		videoUrl,
		{
			...sources,
			speedRegions: [],
			audioRegions: [],
			sourceAudioFallbackPaths: playbackPaths,
		},
		muxer,
	);
}

/**
 * Copies (or re-encodes) the untrimmed source audio. True when audio export is done:
 * the audio was copied, or the source has no audio track.
 */
async function copyUntrimmedSourceAudio(
	parts: AudioExportParts,
	demuxer: WebDemuxer,
	muxer: VideoMuxer,
): Promise<boolean> {
	let audioConfig: AudioDecoderConfig;
	try {
		audioConfig = await demuxer.getDecoderConfig("audio");
	} catch {
		console.warn("[AudioProcessor] No audio track found, skipping");
		return true;
	}

	return parts.transcoder.passthroughAudioStream(demuxer, audioConfig, muxer);
}

/**
 * Writes the export's audio into the WebCodecs muxer:
 * 1) any edit or mix -> the offline mix, encoded to AAC
 * 2) one sidecar track -> demuxed and re-encoded without the trims
 * 3) the recording's own track -> copied as it is, or re-encoded without the trims
 */
export async function muxExportAudio(
	job: AudioExportJob,
	demuxer: WebDemuxer | null,
	muxer: VideoMuxer,
	videoUrl: string,
	edits: AudioExportEdits = {},
): Promise<void> {
	const parts = createParts(job);
	const sources = sortAudioExportEdits(edits);
	const routingPolicy = resolveSourceTrackRoutingPolicy(
		videoUrl,
		sources.sourceAudioFallbackPaths,
	);

	// When speed edits, audio regions, or multiple audio sources need mixing, use offline AudioContext pipeline.
	if (needsOfflineAudioRender(sources, routingPolicy)) {
		await renderAndMuxOfflineAudio(parts, videoUrl, sources, muxer);
		return;
	}

	// Single sidecar audio with no speed/audio edits: demux directly (skips slow real-time rendering).
	if (!routingPolicy.hasEmbeddedSourceAudio && routingPolicy.playbackPaths.length === 1) {
		await processSingleSidecarAudio(
			parts,
			videoUrl,
			sources,
			routingPolicy.playbackPaths,
			muxer,
		);
		return;
	}

	// No speed edits or audio regions: keep the original demux/decode/encode path with trim timestamp remap.
	if (!demuxer) {
		console.warn("[AudioProcessor] No demuxer available, skipping audio");
		return;
	}

	if (
		sources.trimRegions.length === 0 &&
		(await copyUntrimmedSourceAudio(parts, demuxer, muxer))
	) {
		return;
	}

	await parts.transcoder.processTrimOnlyAudio(demuxer, muxer, sources.trimRegions);
}

/** Renders the edited audio mix as a WAV file (for an FFmpeg mux). */
export async function renderEditedAudioTrack(
	job: AudioExportJob,
	videoUrl: string,
	edits: AudioExportEdits = {},
): Promise<Blob> {
	const { mixer } = createParts(job);
	const prepared = await mixer.prepareOfflineRender(videoUrl, sortAudioExportEdits(edits));
	return mixer.renderToWavBlobChunked(prepared);
}
