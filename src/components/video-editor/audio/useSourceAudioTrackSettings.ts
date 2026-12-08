import { useCallback, useMemo, useState } from "react";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import type { SourceAudioTrackMeta, SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";

/** The selected clip, the per-clip and default source-track settings, and the default's setter. */
export interface UseSourceAudioTrackSettingsParams {
	selectedClipId: string | null;
	sourceAudioTrackSettingsByClip: Record<string, SourceAudioTrackSettings>;
	defaultSourceAudioTrackSettings: SourceAudioTrackSettings;
	update: UpdateEditTimeline;
}

export interface UseSourceAudioTrackSettingsResult {
	sourceAudioTrackMeta: SourceAudioTrackMeta;
	selectedClipSourceAudioTrackSettings: SourceAudioTrackSettings;
	getSourceAudioTrackSettingsForClip: (clipId: string | null) => SourceAudioTrackSettings;
	onSourceAudioTracksMetaChange: (tracks: SourceAudioTrackMeta) => void;
}

function isSameTrackMeta(left: SourceAudioTrackMeta, right: SourceAudioTrackMeta): boolean {
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index += 1) {
		const leftTrack = left[index];
		const rightTrack = right[index];
		if (!leftTrack || !rightTrack) return false;
		if (leftTrack.id !== rightTrack.id || leftTrack.label !== rightTrack.label) {
			return false;
		}
	}
	return true;
}

export function useSourceAudioTrackSettings({
	selectedClipId,
	sourceAudioTrackSettingsByClip,
	defaultSourceAudioTrackSettings,
	update,
}: UseSourceAudioTrackSettingsParams): UseSourceAudioTrackSettingsResult {
	const [sourceAudioTrackMeta, setSourceAudioTrackMeta] = useState<SourceAudioTrackMeta>([]);

	const selectedClipSourceAudioTrackSettings = useMemo(() => {
		if (!selectedClipId) {
			return defaultSourceAudioTrackSettings;
		}
		return {
			...defaultSourceAudioTrackSettings,
			...sourceAudioTrackSettingsByClip[selectedClipId],
		};
	}, [defaultSourceAudioTrackSettings, selectedClipId, sourceAudioTrackSettingsByClip]);

	const onSourceAudioTracksMetaChange = useCallback(
		(tracks: SourceAudioTrackMeta) => {
			setSourceAudioTrackMeta((prev) => (isSameTrackMeta(prev, tracks) ? prev : tracks));
			update("defaultSourceAudioTrackSettings", (prev) => {
				const next: SourceAudioTrackSettings = {};
				for (const track of tracks) {
					next[track.id] = prev[track.id] ?? { volume: 1, normalize: false };
				}
				const prevKeys = Object.keys(prev);
				const nextKeys = Object.keys(next);
				if (prevKeys.length !== nextKeys.length) {
					return next;
				}
				for (const key of nextKeys) {
					const prevSetting = prev[key];
					const nextSetting = next[key];
					if (!prevSetting || !nextSetting) {
						return next;
					}
					if (
						prevSetting.volume !== nextSetting.volume ||
						prevSetting.normalize !== nextSetting.normalize
					) {
						return next;
					}
				}
				return prev;
			});
		},
		[update],
	);

	const getSourceAudioTrackSettingsForClip = useCallback(
		(clipId: string | null): SourceAudioTrackSettings => {
			if (!clipId) {
				return defaultSourceAudioTrackSettings;
			}
			return {
				...defaultSourceAudioTrackSettings,
				...sourceAudioTrackSettingsByClip[clipId],
			};
		},
		[defaultSourceAudioTrackSettings, sourceAudioTrackSettingsByClip],
	);

	return {
		sourceAudioTrackMeta,
		selectedClipSourceAudioTrackSettings,
		getSourceAudioTrackSettingsForClip,
		onSourceAudioTracksMetaChange,
	};
}
