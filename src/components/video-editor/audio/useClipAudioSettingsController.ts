import { useMemo } from "react";
import {
	type UseSourceAudioTrackSettingsParams,
	useSourceAudioTrackSettings,
} from "./useSourceAudioTrackSettings";

export function useClipAudioSettingsController({
	selectedClipId,
	sourceAudioTrackSettingsByClip,
	defaultSourceAudioTrackSettings,
	update,
}: UseSourceAudioTrackSettingsParams) {
	const {
		sourceAudioTrackMeta,
		selectedClipSourceAudioTrackSettings,
		getSourceAudioTrackSettingsForClip,
		onSourceAudioTracksMetaChange,
	} = useSourceAudioTrackSettings({
		selectedClipId,
		sourceAudioTrackSettingsByClip,
		defaultSourceAudioTrackSettings,
		update,
	});

	// The clip under the playhead resolves its preview gain next to the preview (see
	// usePreviewAudioAtPlayhead); this hook only tracks which embedded track exists.
	const embeddedTrackId = useMemo<"mixed" | "system">(() => {
		const hasMixedTrack = sourceAudioTrackMeta.some((track) => track.id === "mixed");
		if (hasMixedTrack) return "mixed";
		const hasSystemTrack = sourceAudioTrackMeta.some((track) => track.id === "system");
		return hasSystemTrack ? "system" : "mixed";
	}, [sourceAudioTrackMeta]);

	return {
		sourceAudioTrackMeta,
		selectedClipSourceAudioTrackSettings,
		getSourceAudioTrackSettingsForClip,
		onSourceAudioTracksMetaChange,
		embeddedTrackId,
	};
}
