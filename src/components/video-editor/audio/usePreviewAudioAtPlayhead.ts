import { useCallback, useMemo } from "react";
import { resolveAudioRegionGain } from "@/lib/exporter/audioProcessorShared";
import { getSourceTrackIdFromPath } from "@/lib/exporter/audioRoutingEngine";
import type { AudioRegion, SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";
import {
	type ClipRegion,
	findClipAtTimelineTime,
	mapTimelineTimeToSourceTime,
} from "@/lib/scene/model/clips";
import { isClipMutedById } from "./clipAudio";
import { type LoudnessAnalysisRequest, useNormalizedAudioGains } from "./previewLoudnessCache";
import { useAudioPreviewSync } from "./useAudioPreviewSync";
import type { EditorAudio } from "./useVideoEditorAudio";

/** Preview gain of one source track from its per-clip settings and measured loudness makeup gain. */
export function getSourceTrackPreviewGain(
	settings: SourceAudioTrackSettings,
	trackId: string,
	measuredMakeupGain = 1,
): number {
	const track = settings[trackId] ?? { volume: 1, normalize: false };
	return resolveAudioRegionGain(track, measuredMakeupGain);
}

interface UsePreviewAudioAtPlayheadParams {
	timelineTime: number;
	isPlaying: boolean;
	previewVolume: number;
	duration: number;
	clipRegions: ClipRegion[];
	audioRegions: AudioRegion[];
	sourceAudioFallbackRefreshKey: number;
	audio: EditorAudio;
}

/**
 * Keeps companion and user audio tracks in sync with the committed playhead and resolves
 * the preview gain of the clip under it. Lives next to the preview rather than in the editor
 * root so the ~20 Hz playhead commits re-render only the preview subtree.
 */
export function usePreviewAudioAtPlayhead({
	timelineTime,
	isPlaying,
	previewVolume,
	duration,
	clipRegions,
	audioRegions,
	sourceAudioFallbackRefreshKey,
	audio,
}: UsePreviewAudioAtPlayheadParams) {
	const activeClip = useMemo(
		() => findClipAtTimelineTime(timelineTime * 1000, clipRegions) ?? null,
		[clipRegions, timelineTime],
	);
	const activeClipId = activeClip?.id ?? null;
	const isCurrentClipMuted = useMemo(
		() => activeClipId === null || isClipMutedById(activeClipId, clipRegions),
		[activeClipId, clipRegions],
	);
	const {
		embeddedSourcePath,
		getSourceAudioTrackSettingsForClip,
		selectedClipSourceAudioTrackSettings,
		embeddedTrackId,
		previewSourceAudioFallbackPaths,
		shouldMutePreviewVideo,
	} = audio;
	const previewSourceAudioTrackSettings = useMemo(
		() =>
			activeClipId
				? getSourceAudioTrackSettingsForClip(activeClipId)
				: selectedClipSourceAudioTrackSettings,
		[activeClipId, getSourceAudioTrackSettingsForClip, selectedClipSourceAudioTrackSettings],
	);

	const loudnessRequests = useMemo<LoudnessAnalysisRequest[]>(() => {
		const requests: LoudnessAnalysisRequest[] = [];
		if (
			!shouldMutePreviewVideo &&
			embeddedSourcePath &&
			previewSourceAudioTrackSettings[embeddedTrackId]?.normalize
		) {
			requests.push({
				key: `embedded:${embeddedTrackId}`,
				path: embeddedSourcePath,
				enabled: true,
			});
		}
		for (const audioPath of previewSourceAudioFallbackPaths) {
			const trackId = getSourceTrackIdFromPath(audioPath);
			if (previewSourceAudioTrackSettings[trackId]?.normalize) {
				requests.push({
					key: `source:${audioPath}`,
					path: audioPath,
					enabled: true,
				});
			}
		}
		for (const region of audioRegions) {
			if (region.normalize && region.audioPath) {
				requests.push({
					key: `region:${region.id}`,
					path: region.audioPath,
					enabled: true,
				});
			}
		}
		return requests;
	}, [
		audioRegions,
		embeddedSourcePath,
		embeddedTrackId,
		previewSourceAudioFallbackPaths,
		previewSourceAudioTrackSettings,
		shouldMutePreviewVideo,
	]);

	const normalizedGains = useNormalizedAudioGains(
		loudnessRequests,
		sourceAudioFallbackRefreshKey,
	);
	const regionNormalizeGainById = useMemo(() => {
		const gains: Record<string, number> = {};
		for (const region of audioRegions) {
			const measured = normalizedGains[`region:${region.id}`];
			if (measured !== undefined) {
				gains[region.id] = measured;
			}
		}
		return gains;
	}, [audioRegions, normalizedGains]);

	const embeddedSourcePreviewGain = useMemo(
		() =>
			getSourceTrackPreviewGain(
				previewSourceAudioTrackSettings,
				embeddedTrackId,
				normalizedGains[`embedded:${embeddedTrackId}`],
			),
		[embeddedTrackId, normalizedGains, previewSourceAudioTrackSettings],
	);
	const getSourceTrackPreviewGainForPath = useCallback(
		(audioPath: string) =>
			getSourceTrackPreviewGain(
				previewSourceAudioTrackSettings,
				getSourceTrackIdFromPath(audioPath),
				normalizedGains[`source:${audioPath}`],
			),
		[normalizedGains, previewSourceAudioTrackSettings],
	);

	useAudioPreviewSync({
		audioRegions,
		regionNormalizeGainById,
		previewVolume,
		isPlaying,
		currentTime: mapTimelineTimeToSourceTime(timelineTime * 1000, clipRegions) / 1000,
		timelineTime,
		duration,
		sourcePlaybackRate: activeClip?.speed ?? 1,
		previewSourceAudioFallbackPaths: audio.previewSourceAudioFallbackPaths,
		sourceAudioFallbackStartDelayMsByPath: audio.sourceAudioFallbackStartDelayMsByPath,
		sourceAudioResourceVersion: sourceAudioFallbackRefreshKey,
		isCurrentClipMuted,
		getSourceTrackPreviewGain: getSourceTrackPreviewGainForPath,
		onSourceFallbackLoadError: audio.onSourceFallbackLoadError,
	});

	return { activeClipId, isCurrentClipMuted, embeddedSourcePreviewGain };
}
