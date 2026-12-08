import { getEffectiveVideoStreamDurationSeconds } from "@/lib/mediaTiming";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { hasNonDefaultSourceTrackSettings } from "../audioProcessorShared";
import { requiresClipTimelineRendering } from "../clipTimeline";
import {
	buildEditedTrackSourceSegments,
	classifyEditedTrackStrategy,
} from "../editedTrackStrategy";
import { getLocalFilePath } from "../localMediaSource";
import { resolveSourceAudioFallbackPaths } from "../sourceAudioFallback";
import type { DecodedVideoInfo } from "../streamingDecoder";
import type { VideoExporterConfig } from "./videoExporterConfig";

export type NativeAudioPlan =
	| {
			audioMode: "none";
	  }
	| {
			audioMode: "copy-source" | "trim-source";
			audioSourcePath: string;
			audioSourceCodec?: string;
			trimSegments?: Array<{ startMs: number; endMs: number }>;
	  }
	| {
			audioMode: "edited-track";
			strategy: "offline-render-fallback";
			sourceAudioFallbackPaths?: string[];
	  }
	| {
			audioMode: "edited-track";
			strategy: "filtergraph-fast-path";
			audioSourcePath: string;
			audioSourceCodec?: string;
			audioSourceSampleRate: number;
			editedTrackSegments: Array<{
				startMs: number;
				endMs: number;
				speed: number;
			}>;
	  };

/** How an export's audio is produced, and whether FFmpeg muxes it afterwards. */
export interface ExportAudioDecision {
	nativeAudioPlan: NativeAudioPlan;
	shouldUsePitchPreservingFfmpegAudio: boolean;
	shouldUseFfmpegAudioFallback: boolean;
}

/** The config fields an export's audio plan depends on. */
export type NativeAudioPlanConfig = Pick<
	VideoExporterConfig,
	| "videoUrl"
	| "videoOnly"
	| "sourceAudioFallbackPaths"
	| "sourceAudioFallbackStartDelayMsByPath"
	| "sourceAudioTrackSettings"
> & {
	timeline: Pick<RenderTimeline, "trimRegions" | "speedRegions" | "audioRegions" | "clipRegions">;
};

/** Where a native export reads its audio from. */
interface NativeAudioSources {
	sourceAudioFallbackPaths: string[];
	hasTimedSourceAudioFallback: boolean;
	primaryAudioSourcePath: string | null;
	usesEmbeddedPrimaryAudio: boolean;
	primaryAudioSourceSampleRate: number | undefined;
	primaryAudioSourceCodec: string | undefined;
}

const FILTERGRAPH_FALLBACK_AUDIO_SAMPLE_RATE = 48_000;

/** Lets the FFmpeg mux stream-copy compatible source audio instead of re-encoding it. */
export function getNativeAudioPlanSourceCodec(audioPlan: NativeAudioPlan): string | null {
	if (
		audioPlan.audioMode === "copy-source" ||
		audioPlan.audioMode === "trim-source" ||
		(audioPlan.audioMode === "edited-track" && audioPlan.strategy === "filtergraph-fast-path")
	) {
		return audioPlan.audioSourceCodec ?? null;
	}

	return null;
}

/**
 * Plans whose finalize-time mux may filter or re-encode source audio. The main
 * process decides (after probing the codec if needed) whether to prepare the
 * AAC track while frames are still encoding.
 */
export function shouldPrepareNativeSourceAudioEarly(audioPlan: NativeAudioPlan): boolean {
	return (
		audioPlan.audioMode === "trim-source" ||
		audioPlan.audioMode === "copy-source" ||
		(audioPlan.audioMode === "edited-track" && audioPlan.strategy === "filtergraph-fast-path")
	);
}

/** The finalize-time mux options for plans that read the source audio directly. */
export function getNativeSourceAudioMuxOptions(
	audioPlan: NativeAudioPlan,
	outputDurationSec: number,
) {
	const isFastPath =
		audioPlan.audioMode === "edited-track" && audioPlan.strategy === "filtergraph-fast-path";
	return {
		audioMode: audioPlan.audioMode,
		audioSourcePath:
			audioPlan.audioMode === "copy-source" ||
			audioPlan.audioMode === "trim-source" ||
			isFastPath
				? audioPlan.audioSourcePath
				: null,
		audioSourceCodec: getNativeAudioPlanSourceCodec(audioPlan),
		trimSegments: audioPlan.audioMode === "trim-source" ? audioPlan.trimSegments : undefined,
		editedTrackStrategy:
			audioPlan.audioMode === "edited-track" ? audioPlan.strategy : undefined,
		editedTrackSegments: isFastPath ? audioPlan.editedTrackSegments : undefined,
		audioSourceSampleRate: isFastPath ? audioPlan.audioSourceSampleRate : undefined,
		outputDurationSec,
	};
}

function getSourceDurationMs(videoInfo: DecodedVideoInfo): number {
	return Math.max(
		0,
		Math.round(
			getEffectiveVideoStreamDurationSeconds({
				duration: videoInfo.duration,
				streamDuration: videoInfo.streamDuration,
			}) * 1000,
		),
	);
}

function getNativeVideoSourcePath(config: NativeAudioPlanConfig): string | null {
	return config.videoUrl ? getLocalFilePath(config.videoUrl) : null;
}

function buildNativeTrimSegments(
	config: NativeAudioPlanConfig,
	durationMs: number,
): Array<{ startMs: number; endMs: number }> {
	const trimRegions = [...config.timeline.trimRegions].sort((a, b) => a.startMs - b.startMs);
	if (trimRegions.length === 0) {
		return [{ startMs: 0, endMs: Math.max(0, durationMs) }];
	}

	const segments: Array<{ startMs: number; endMs: number }> = [];
	let cursorMs = 0;

	for (const region of trimRegions) {
		const startMs = Math.max(0, Math.min(region.startMs, durationMs));
		const endMs = Math.max(startMs, Math.min(region.endMs, durationMs));
		if (startMs > cursorMs) {
			segments.push({ startMs: cursorMs, endMs: startMs });
		}
		cursorMs = Math.max(cursorMs, endMs);
	}

	if (cursorMs < durationMs) {
		segments.push({ startMs: cursorMs, endMs: durationMs });
	}

	return segments.filter((segment) => segment.endMs - segment.startMs > 0.5);
}

function getNativeAudioFallbackPaths(
	config: NativeAudioPlanConfig,
	videoInfo: DecodedVideoInfo,
): string[] {
	const sourceAudioFallbackPaths = (config.sourceAudioFallbackPaths ?? []).filter(
		(audioPath) => typeof audioPath === "string" && audioPath.trim().length > 0,
	);
	const localVideoSourcePath = getNativeVideoSourcePath(config);
	if (!videoInfo.hasAudio || !localVideoSourcePath) {
		return sourceAudioFallbackPaths;
	}

	const { externalAudioPaths } = resolveSourceAudioFallbackPaths(
		localVideoSourcePath,
		sourceAudioFallbackPaths,
	);
	if (externalAudioPaths.length === 0) {
		return sourceAudioFallbackPaths;
	}

	return [localVideoSourcePath, ...externalAudioPaths];
}

function resolveNativeAudioSources(
	config: NativeAudioPlanConfig,
	videoInfo: DecodedVideoInfo,
): NativeAudioSources {
	const sourceAudioFallbackPaths = getNativeAudioFallbackPaths(config, videoInfo);
	const hasTimedSourceAudioFallback = sourceAudioFallbackPaths.some(
		(audioPath) => (config.sourceAudioFallbackStartDelayMsByPath?.[audioPath] ?? 0) > 0,
	);
	const localVideoSourcePath = getNativeVideoSourcePath(config);
	const primaryAudioSourcePath =
		(videoInfo.hasAudio ? localVideoSourcePath : null) ?? sourceAudioFallbackPaths[0] ?? null;
	const usesEmbeddedPrimaryAudio =
		Boolean(videoInfo.hasAudio) && primaryAudioSourcePath === localVideoSourcePath;
	const primaryAudioSourceSampleRate = usesEmbeddedPrimaryAudio
		? videoInfo.audioSampleRate
		: FILTERGRAPH_FALLBACK_AUDIO_SAMPLE_RATE;
	const primaryAudioSourceCodec = usesEmbeddedPrimaryAudio ? videoInfo.audioCodec : undefined;
	return {
		sourceAudioFallbackPaths,
		hasTimedSourceAudioFallback,
		primaryAudioSourcePath,
		usesEmbeddedPrimaryAudio,
		primaryAudioSourceSampleRate,
		primaryAudioSourceCodec,
	};
}

/** Whether the edit itself needs a rendered track: clip timeline, levels or muted clips. */
function requiresRenderedEditedTrack(config: NativeAudioPlanConfig): boolean {
	return (
		requiresClipTimelineRendering(config.timeline.clipRegions) ||
		hasNonDefaultSourceTrackSettings(config.sourceAudioTrackSettings) ||
		config.timeline.clipRegions.some((clip) => Boolean(clip.muted))
	);
}

/** Whether the exported audio must be an edited track (any edit, mix or level change). */
function needsEditedAudioTrack(
	config: NativeAudioPlanConfig,
	sources: NativeAudioSources,
	speedRegions: SpeedRegion[],
	audioRegions: AudioRegion[],
): boolean {
	return (
		requiresClipTimelineRendering(config.timeline.clipRegions) ||
		speedRegions.length > 0 ||
		audioRegions.length > 0 ||
		sources.sourceAudioFallbackPaths.length > 1 ||
		sources.hasTimedSourceAudioFallback ||
		hasNonDefaultSourceTrackSettings(config.sourceAudioTrackSettings) ||
		config.timeline.clipRegions.some((clip) => Boolean(clip.muted))
	);
}

/** The edited track: the FFmpeg filtergraph fast path when it applies, else an offline render. */
function buildEditedTrackAudioPlan(
	config: NativeAudioPlanConfig,
	videoInfo: DecodedVideoInfo,
	sources: NativeAudioSources,
	speedRegions: SpeedRegion[],
	audioRegions: AudioRegion[],
): NativeAudioPlan {
	const { primaryAudioSourcePath, primaryAudioSourceSampleRate, sourceAudioFallbackPaths } =
		sources;
	const sourceDurationMs = getSourceDurationMs(videoInfo);
	const trimRegions = config.timeline.trimRegions;
	const canUsePrimaryAudioFiltergraph =
		Boolean(primaryAudioSourcePath) &&
		!sources.hasTimedSourceAudioFallback &&
		(sources.usesEmbeddedPrimaryAudio ||
			sourceAudioFallbackPaths.includes(primaryAudioSourcePath ?? "")) &&
		typeof primaryAudioSourceSampleRate === "number" &&
		Number.isFinite(primaryAudioSourceSampleRate) &&
		primaryAudioSourceSampleRate > 0;
	const strategy =
		canUsePrimaryAudioFiltergraph && !requiresRenderedEditedTrack(config)
			? classifyEditedTrackStrategy({
					primaryAudioSourcePath,
					sourceDurationMs,
					trimRegions,
					speedRegions,
					audioRegions,
					sourceAudioFallbackPaths,
				})
			: "offline-render-fallback";

	if (strategy === "filtergraph-fast-path") {
		const audioSourcePath = primaryAudioSourcePath;
		const audioSourceSampleRate = primaryAudioSourceSampleRate;
		const editedTrackSegments = buildEditedTrackSourceSegments(
			sourceDurationMs,
			trimRegions,
			speedRegions,
		);
		if (
			audioSourcePath &&
			typeof audioSourceSampleRate === "number" &&
			editedTrackSegments.length > 0
		) {
			return {
				audioMode: "edited-track",
				strategy,
				audioSourcePath,
				audioSourceCodec: sources.primaryAudioSourceCodec,
				audioSourceSampleRate,
				editedTrackSegments,
			};
		}
	}

	return {
		audioMode: "edited-track",
		strategy: "offline-render-fallback",
		sourceAudioFallbackPaths,
	};
}

/** How a native export produces its audio: none, the source copied or trimmed, or an edit. */
export function buildNativeAudioPlan(
	config: NativeAudioPlanConfig,
	videoInfo: DecodedVideoInfo,
): NativeAudioPlan {
	if (config.videoOnly) return { audioMode: "none" };
	const speedRegions = config.timeline.speedRegions;
	const audioRegions = config.timeline.audioRegions;
	const sources = resolveNativeAudioSources(config, videoInfo);
	const { sourceAudioFallbackPaths, primaryAudioSourcePath, primaryAudioSourceCodec } = sources;

	if (!videoInfo.hasAudio && sourceAudioFallbackPaths.length === 0 && audioRegions.length === 0) {
		return { audioMode: "none" };
	}

	if (needsEditedAudioTrack(config, sources, speedRegions, audioRegions)) {
		return buildEditedTrackAudioPlan(config, videoInfo, sources, speedRegions, audioRegions);
	}

	if (!primaryAudioSourcePath) {
		return {
			audioMode: "edited-track",
			strategy: "offline-render-fallback",
			sourceAudioFallbackPaths,
		};
	}

	if (config.timeline.trimRegions.length > 0) {
		const trimSegments = buildNativeTrimSegments(config, getSourceDurationMs(videoInfo));
		if (trimSegments.length === 0) {
			return { audioMode: "none" };
		}

		return {
			audioMode: "trim-source",
			audioSourcePath: primaryAudioSourcePath,
			audioSourceCodec: primaryAudioSourceCodec,
			trimSegments,
		};
	}

	return {
		audioMode: "copy-source",
		audioSourcePath: primaryAudioSourcePath,
		audioSourceCodec: primaryAudioSourceCodec,
	};
}
