import type { EditTimeline } from "@/lib/scene/editTimeline";
import type { UpdateEditTimeline } from "../state/useTimelineState";

type Input = Pick<
	EditTimeline,
	"sourceAudioTrackSettingsByClip" | "defaultSourceAudioTrackSettings"
> & {
	selectedClipId: string | null;
	update: UpdateEditTimeline;
};

export function useClipAudioReset({
	selectedClipId,
	sourceAudioTrackSettingsByClip,
	defaultSourceAudioTrackSettings,
	update,
}: Input) {
	const settings = {
		...defaultSourceAudioTrackSettings,
		...(selectedClipId ? sourceAudioTrackSettingsByClip[selectedClipId] : {}),
	};
	return {
		hasClipAudioOverrides:
			selectedClipId !== null &&
			Object.values(settings).some((setting) => setting.volume !== 1 || setting.normalize),
		onResetClipAudio: () => {
			if (!selectedClipId) return;
			update("sourceAudioTrackSettingsByClip", (current) => {
				const effective = {
					...defaultSourceAudioTrackSettings,
					...current[selectedClipId],
				};
				// Explicit neutral values also override inherited project settings.
				return {
					...current,
					[selectedClipId]: Object.fromEntries(
						Object.keys(effective).map((id) => [id, { volume: 1, normalize: false }]),
					),
				};
			});
		},
	};
}
