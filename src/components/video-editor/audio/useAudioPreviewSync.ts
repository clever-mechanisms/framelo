import { useEffect, useMemo, useRef, useState } from "react";
import { buildResolvedAudioPlan, type ResolvedAudioTrack } from "@/lib/exporter/audioRoutingEngine";
import { enablePitchPreservingPlayback, getMediaSyncPlaybackRate } from "@/lib/mediaTiming";
import { type AudioRegion, computeAudioFadeEnvelope } from "@/lib/scene/model/audioTypes";
import {
	type AudioElementPool,
	releaseAudioElementPool,
	type SourceSyncPointRef,
	useAudioElementPool,
	useSourceAudioElements,
	useUserAudioElements,
} from "./audioPreviewElements";
import { applyPreviewElementGain } from "./previewAudioGainStage";
import { type SourceAudioSync, syncSourceAudioElement } from "./sourceAudioElementSync";

const SOURCE_AUDIO_PREVIEW_PLAYING_SEEK_DRIFT_SECONDS = 0.18;
const SOURCE_AUDIO_PREVIEW_PAUSED_SEEK_DRIFT_SECONDS = 0.01;
const SOURCE_AUDIO_PREVIEW_JUMP_SECONDS = 0.25;

/**
 * A source jump is a seek or cut: the source moved differently from what the
 * timeline advance at the clip's speed explains. Comparing against the expected
 * advance keeps fast clips (and throttled playhead updates) from looking like seeks.
 */
export function didSourceTimelineJump({
	previous,
	sourceTime,
	timelineTime,
	sourcePlaybackRate,
}: {
	previous: { source: number; timeline: number } | null;
	sourceTime: number;
	timelineTime: number;
	sourcePlaybackRate: number;
}): boolean {
	if (previous === null) return true;
	const timelineDelta = timelineTime - previous.timeline;
	if (Math.abs(timelineDelta) > SOURCE_AUDIO_PREVIEW_JUMP_SECONDS) return true;
	const rate =
		Number.isFinite(sourcePlaybackRate) && sourcePlaybackRate > 0 ? sourcePlaybackRate : 1;
	const expectedSourceDelta = timelineDelta * rate;
	return (
		Math.abs(sourceTime - previous.source - expectedSourceDelta) >
		SOURCE_AUDIO_PREVIEW_JUMP_SECONDS
	);
}

interface UseAudioPreviewSyncParams {
	audioRegions: AudioRegion[];
	regionNormalizeGainById?: Record<string, number>;
	previewVolume: number;
	isPlaying: boolean;
	currentTime: number;
	timelineTime: number;
	duration: number;
	sourcePlaybackRate: number;
	previewSourceAudioFallbackPaths: string[];
	sourceAudioFallbackStartDelayMsByPath: Record<string, number>;
	sourceAudioResourceVersion: number;
	isCurrentClipMuted: boolean;
	getSourceTrackPreviewGain: (audioPath: string) => number;
	onSourceFallbackLoadError: (error: unknown) => void;
}

/** Plays a user audio region at `offsetSeconds` into it, nudging its rate to stay in sync. */
function playUserTrackAt(audio: HTMLAudioElement, offsetSeconds: number): void {
	enablePitchPreservingPlayback(audio);
	if (!audio.seeking && Math.abs(audio.currentTime - offsetSeconds) > 0.2) {
		audio.currentTime = offsetSeconds;
	}
	const syncedPlaybackRate = getMediaSyncPlaybackRate({
		basePlaybackRate: 1,
		currentTime: audio.currentTime,
		targetTime: offsetSeconds,
	});
	if (Math.abs(audio.playbackRate - syncedPlaybackRate) > 0.001) {
		audio.playbackRate = syncedPlaybackRate;
	}
	if (audio.paused) {
		audio.play().catch(() => undefined);
	}
}

export function useAudioPreviewSync(params: UseAudioPreviewSyncParams) {
	const { audioRegions, previewSourceAudioFallbackPaths, regionNormalizeGainById } = params;
	const resolvedPlan = useMemo(
		() =>
			buildResolvedAudioPlan({
				videoResource: null,
				sourceAudioFallbackPaths: previewSourceAudioFallbackPaths,
				audioRegions,
				regionNormalizeGainById,
			}),
		[audioRegions, previewSourceAudioFallbackPaths, regionNormalizeGainById],
	);
	const resolvedUserTracks = useMemo(
		() => resolvedPlan.tracks.filter((track) => track.kind === "user"),
		[resolvedPlan],
	);
	const resolvedSourceTracks = useMemo(
		() => resolvedPlan.tracks.filter((track) => track.kind !== "user"),
		[resolvedPlan],
	);

	const userPool = useAudioElementPool();
	const sourcePool = useAudioElementPool();
	const lastSourceAudioSyncTimeRef: SourceSyncPointRef = useRef(null);
	const [sourceLoadVersion, setSourceLoadVersion] = useState(0);

	useUserAudioElements(userPool, resolvedUserTracks, params.previewVolume);
	useSourceAudioElements(
		sourcePool,
		resolvedSourceTracks,
		params,
		lastSourceAudioSyncTimeRef,
		setSourceLoadVersion,
	);

	useEffect(() => {
		return () => {
			releaseAudioElementPool(userPool);
			releaseAudioElementPool(sourcePool);
			lastSourceAudioSyncTimeRef.current = null;
		};
	}, [sourcePool, userPool]);

	useUserTrackPlayback(
		userPool,
		resolvedUserTracks,
		params.isPlaying,
		params.timelineTime,
		params.previewVolume,
	);
	useSourceTrackPlayback(
		sourcePool,
		resolvedSourceTracks,
		params,
		lastSourceAudioSyncTimeRef,
		sourceLoadVersion,
	);
}

/** A region stretched past the end of its file plays (and fades out) only as long as the file. */
function resolvePlayableRegionMs(regionMs: number, fileDurationSec: number): number {
	const fileMs = fileDurationSec * 1000;
	const clampedRegionMs = Math.max(0, regionMs);
	return Number.isFinite(fileMs) && fileMs > 0
		? Math.min(clampedRegionMs, fileMs)
		: clampedRegionMs;
}

/** Plays each user audio region while the playhead is inside it, applying its fade ramps. */
function useUserTrackPlayback(
	pool: AudioElementPool,
	tracks: ResolvedAudioTrack[],
	isPlaying: boolean,
	timelineTime: number,
	previewVolume: number,
): void {
	useEffect(() => {
		const currentTimeMs = timelineTime * 1000;

		for (const track of tracks) {
			const audio = pool.elements.get(track.id);
			if (!audio) continue;

			const startMs = track.timelineBinding.startMs;
			const endMs = track.timelineBinding.endMs;
			const durationMs = resolvePlayableRegionMs(endMs - startMs, audio.duration);
			const isInRegion = currentTimeMs >= startMs && currentTimeMs < endMs;
			const fadeMultiplier = computeAudioFadeEnvelope(
				currentTimeMs - startMs,
				durationMs,
				track.fadeInMs,
				track.fadeOutMs,
			);
			const shouldPlay = isPlaying && isInRegion;
			applyPreviewElementGain(audio, track.gain * fadeMultiplier * previewVolume, shouldPlay);

			if (shouldPlay) {
				playUserTrackAt(audio, (currentTimeMs - startMs) / 1000);
			} else if (!audio.paused) {
				audio.pause();
			}
		}
	}, [isPlaying, pool, previewVolume, tracks, timelineTime]);
}

/** Syncs the companion source tracks to the playhead on every tick and after each load. */
function useSourceTrackPlayback(
	pool: AudioElementPool,
	tracks: ResolvedAudioTrack[],
	params: UseAudioPreviewSyncParams,
	lastSyncRef: SourceSyncPointRef,
	sourceLoadVersion: number,
): void {
	const {
		currentTime,
		timelineTime,
		duration,
		sourcePlaybackRate,
		getSourceTrackPreviewGain,
		isCurrentClipMuted,
		isPlaying,
		previewVolume,
		sourceAudioFallbackStartDelayMsByPath,
	} = params;
	useEffect(() => {
		if (tracks.length === 0) {
			lastSyncRef.current = null;
			return;
		}
		const seekedListeners: Array<{ audio: HTMLAudioElement; finishSeek: () => void }> = [];
		// A newly resolved source must pass the same playback checks as timeline updates.
		void sourceLoadVersion;

		const sync: SourceAudioSync = {
			cancelled: false,
			currentTime,
			duration,
			isPlaying,
			isCurrentClipMuted,
			previewVolume,
			sourcePlaybackRate,
			timelineJumped: didSourceTimelineJump({
				previous: lastSyncRef.current,
				sourceTime: currentTime,
				timelineTime,
				sourcePlaybackRate,
			}),
			driftThreshold: isPlaying
				? SOURCE_AUDIO_PREVIEW_PLAYING_SEEK_DRIFT_SECONDS
				: SOURCE_AUDIO_PREVIEW_PAUSED_SEEK_DRIFT_SECONDS,
			getSourceTrackPreviewGain,
			startDelayMsByPath: sourceAudioFallbackStartDelayMsByPath,
		};

		for (const audio of pool.elements.values()) {
			const finishSeek = syncSourceAudioElement(audio, sync);
			if (finishSeek) seekedListeners.push({ audio, finishSeek });
		}

		lastSyncRef.current = { source: currentTime, timeline: timelineTime };
		return () => {
			sync.cancelled = true;
			for (const { audio, finishSeek } of seekedListeners) {
				audio.removeEventListener("seeked", finishSeek);
			}
		};
	}, [
		sourceLoadVersion,
		currentTime,
		timelineTime,
		duration,
		sourcePlaybackRate,
		getSourceTrackPreviewGain,
		isCurrentClipMuted,
		isPlaying,
		lastSyncRef,
		pool,
		previewVolume,
		tracks,
		sourceAudioFallbackStartDelayMsByPath,
	]);
}
