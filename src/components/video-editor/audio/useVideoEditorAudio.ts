import { useMemo } from "react";
import { resolveSourceTrackRoutingPolicy } from "@/lib/exporter/sourceTrackRoutingPolicy";
import { getLocalMediaServerPath } from "@/lib/localMediaUrl";
import type { MicNoiseRemovalLevel } from "@/lib/voiceCleanup";
import { useClipAudioSettingsController } from "./useClipAudioSettingsController";
import { useMicNoiseRemoval } from "./useMicNoiseRemoval";
import { useRecordingAudioMixNotice } from "./useRecordingAudioMixNotice";
import { useSourceAudioFallback } from "./useSourceAudioFallback";
import type { UseSourceAudioTrackSettingsParams } from "./useSourceAudioTrackSettings";

interface UseVideoEditorAudioParams extends UseSourceAudioTrackSettingsParams {
	currentSourcePath: string | null;
	sourceAudioFallbackRefreshKey?: number;
	/** "Clean up voice" level of the project; swaps in a cleaned mic sidecar when on. */
	micNoiseRemoval?: MicNoiseRemovalLevel;
	summarizeErrorMessage: (message: string) => string;
	onSourceFallbackLoadError: (error: unknown) => void;
}

export function useVideoEditorAudio({
	currentSourcePath,
	selectedClipId,
	sourceAudioTrackSettingsByClip,
	defaultSourceAudioTrackSettings,
	update,
	sourceAudioFallbackRefreshKey = 0,
	micNoiseRemoval = "off",
	summarizeErrorMessage,
	onSourceFallbackLoadError,
}: UseVideoEditorAudioParams) {
	const fallbackLookupSourcePath = useMemo(
		() =>
			(currentSourcePath ? getLocalMediaServerPath(currentSourcePath) : null) ??
			currentSourcePath,
		[currentSourcePath],
	);

	const recordedAudio = useSourceAudioFallback({
		currentSourcePath: fallbackLookupSourcePath,
		refreshKey: sourceAudioFallbackRefreshKey,
		summarizeErrorMessage,
	});
	// Everything below (preview routing, export) reads the mic through this swap.
	const {
		sourceAudioFallbackPaths,
		sourceAudioFallbackStartDelayMsByPath,
		sourceAudioFallbackStatus,
		micNoiseRemovalState,
	} = useMicNoiseRemoval({
		level: micNoiseRemoval,
		videoResource: currentSourcePath,
		...recordedAudio,
		micVolume: defaultSourceAudioTrackSettings.mic?.volume ?? 1,
		recordingVolume: defaultSourceAudioTrackSettings.mixed?.volume ?? 1,
		resourceVersion: sourceAudioFallbackRefreshKey,
	});
	useRecordingAudioMixNotice(fallbackLookupSourcePath);

	const sourceTrackRoutingPolicy = useMemo(
		() => resolveSourceTrackRoutingPolicy(currentSourcePath, sourceAudioFallbackPaths),
		[currentSourcePath, sourceAudioFallbackPaths],
	);
	const previewSourceAudioFallbackPaths = sourceTrackRoutingPolicy.playbackPaths;
	const shouldMutePreviewVideo = sourceTrackRoutingPolicy.muteEmbeddedPreview;

	const {
		sourceAudioTrackMeta,
		selectedClipSourceAudioTrackSettings,
		getSourceAudioTrackSettingsForClip,
		onSourceAudioTracksMetaChange,
		embeddedTrackId,
	} = useClipAudioSettingsController({
		selectedClipId,
		sourceAudioTrackSettingsByClip,
		defaultSourceAudioTrackSettings,
		update,
	});

	// Playhead-dependent preview audio (track sync, active-clip gain) runs in
	// usePreviewAudioAtPlayhead next to the preview so the editor root does not
	// re-render on every playhead commit.
	return useMemo(
		() => ({
			embeddedSourcePath: currentSourcePath,
			sourceAudioFallbackStatus,
			sourceAudioFallbackPaths,
			sourceAudioFallbackStartDelayMsByPath,
			previewSourceAudioFallbackPaths,
			shouldMutePreviewVideo,
			sourceAudioTrackMeta,
			selectedClipSourceAudioTrackSettings,
			getSourceAudioTrackSettingsForClip,
			onSourceAudioTracksMetaChange,
			embeddedTrackId,
			onSourceFallbackLoadError,
			micNoiseRemovalState,
		}),
		[
			currentSourcePath,
			sourceAudioFallbackStatus,
			sourceAudioFallbackPaths,
			sourceAudioFallbackStartDelayMsByPath,
			previewSourceAudioFallbackPaths,
			shouldMutePreviewVideo,
			sourceAudioTrackMeta,
			selectedClipSourceAudioTrackSettings,
			getSourceAudioTrackSettingsForClip,
			onSourceAudioTracksMetaChange,
			embeddedTrackId,
			onSourceFallbackLoadError,
			micNoiseRemovalState,
		],
	);
}

/** The recorded audio as the timeline editing controller hands it to the panels and export. */
export type EditorAudio = ReturnType<typeof useVideoEditorAudio>;
