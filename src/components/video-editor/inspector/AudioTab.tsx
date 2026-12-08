import { Button } from "@/components/ui/button";
import { MusicNotes, Plus, SpeakerX } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { DEFAULT_MIC_NOISE_REMOVAL } from "@/lib/voiceCleanup";
import {
	areRecordedTracksNormalized,
	orderRecordedAudioTracks,
	setRecordedTracksNormalize,
	setRecordedTrackVolume,
} from "../audio/recordedAudio";
import { useEditingController } from "../controllers/editorControllers";
import {
	InspectorEmptyState,
	InspectorGroup,
	InspectorStack,
	LIST_ROW_CLASS,
	ResetButton,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { useEditorRefs, useEditorTimeline } from "../state/editorStore";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { formatInspectorSpan, getAudioFileName } from "./inspectorItem";
import { getInspectorTabLabel } from "./inspectorTabs";
import { RemoveSilencesSection } from "./RemoveSilencesSection";
import { VoiceCleanupControl } from "./VoiceCleanupControl";

const TRACK_LABELS: Record<string, { key: string; label: string }> = {
	mic: { key: "audio.microphone", label: "Microphone" },
	system: { key: "audio.systemAudio", label: "System audio" },
	mixed: { key: "audio.recordingTrack", label: "Recording" },
};

const percent = (value: number) => `${Math.round(value * 100)}%`;

/** The project-wide volume and loudness of the recording's own tracks, and its voice cleanup. */
function useRecordedAudioChanges(trackIds: string[]) {
	const { update } = useEditorTimeline();
	return {
		onVolumeChange: (trackId: string, volume: number) =>
			update("defaultSourceAudioTrackSettings", (current) =>
				setRecordedTrackVolume(current, trackId, volume),
			),
		onNormalizeChange: (normalize: boolean) =>
			update("defaultSourceAudioTrackSettings", (current) =>
				setRecordedTracksNormalize(current, trackIds, normalize),
			),
		onReset: () => {
			update("defaultSourceAudioTrackSettings", (current) =>
				Object.fromEntries(
					Object.keys(current).map((id) => [id, { volume: 1, normalize: false }]),
				),
			);
			update("micNoiseRemoval", DEFAULT_MIC_NOISE_REMOVAL);
		},
	};
}

/** Audio tab: recorded audio levels and the music and sounds added on the timeline. */
export function AudioTab() {
	const { edit, update } = useEditorTimeline();
	const {
		audioRegions,
		defaultSourceAudioTrackSettings: recordedAudioSettings,
		micNoiseRemoval,
	} = edit;
	const { timelineRef } = useEditorRefs();
	const { audio, audioCommands } = useEditingController();
	// The recording's own tracks (microphone, system audio, or one mixed track).
	const recordedAudioTracks = audio.sourceAudioTrackMeta ?? [];
	const { micNoiseRemovalState = { status: "off" } } = audio;
	const recordedChanges = useRecordedAudioChanges(recordedAudioTracks.map((track) => track.id));
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const tracks = orderRecordedAudioTracks(recordedAudioTracks);
	const trackIds = tracks.map((track) => track.id);
	const regions = [...audioRegions].sort((left, right) => left.startMs - right.startMs);

	return (
		<InspectorPanel
			tab="audio"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "audio")}
					actions={
						// Reset covers the recorded audio; music and sounds are edited one by one.
						tracks.length > 0 ? (
							<ResetButton
								label={t("common.actions.reset", "Reset")}
								onClick={recordedChanges.onReset}
							/>
						) : null
					}
				/>
			}
		>
			<InspectorStack>
				<InspectorGroup title={tSettings("audio.recorded", "Recorded audio")}>
					{tracks.length > 0 ? (
						<>
							{tracks.map((track) => {
								const label = TRACK_LABELS[track.id];
								return (
									<SliderControl
										key={track.id}
										label={
											label ? tSettings(label.key, label.label) : track.label
										}
										value={recordedAudioSettings[track.id]?.volume ?? 1}
										min={0}
										max={1}
										step={0.01}
										onChange={(volume) =>
											recordedChanges.onVolumeChange(track.id, volume)
										}
										formatValue={percent}
									/>
								);
							})}
							<ToggleRow
								label={tSettings("audio.evenOutLoudness", "Even out loudness")}
								checked={areRecordedTracksNormalized(
									recordedAudioSettings,
									trackIds,
								)}
								onCheckedChange={recordedChanges.onNormalizeChange}
							/>
							<VoiceCleanupControl
								value={micNoiseRemoval}
								state={micNoiseRemovalState}
								onChange={(level) => update("micNoiseRemoval", level)}
								tSettings={tSettings}
							/>
						</>
					) : (
						<InspectorEmptyState
							icon={SpeakerX}
							description={tSettings(
								"audio.noRecordedAudio",
								"This video has no recorded sound.",
							)}
						/>
					)}
				</InspectorGroup>

				<RemoveSilencesSection controller={audioCommands.silenceRemoval} />

				<InspectorGroup title={tSettings("audio.music", "Music and sounds")}>
					{regions.length > 0 ? (
						<ul
							aria-label={tSettings("audio.music", "Music and sounds")}
							className="-my-1 flex flex-col"
						>
							{regions.map((region) => {
								const name =
									getAudioFileName(region) ??
									tSettings("audio.untitled", "Audio file");
								return (
									<li key={region.id}>
										{/* Same row as the Zoom tab's list: icon, name, value, time range. */}
										<button
											type="button"
											onClick={() =>
												audioCommands.handleSelectAudio(region.id)
											}
											className={LIST_ROW_CLASS}
											title={name}
										>
											<MusicNotes
												className="size-4 shrink-0 text-muted"
												aria-hidden="true"
											/>
											<span className="min-w-0 flex-1 truncate">{name}</span>
											<span className="shrink-0 text-xs tabular-nums text-muted">
												{percent(region.volume ?? 1)}
											</span>
											<span className="w-24 shrink-0 text-right text-xs tabular-nums text-muted">
												{formatInspectorSpan(region)}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					) : (
						<InspectorEmptyState
							icon={MusicNotes}
							description={tSettings(
								"audio.noMusic",
								"No music or sounds yet. Added files start at the playhead.",
							)}
						/>
					)}
					{/* The one action that adds a file, styled and spaced like the Camera tab's
					    "Upload footage": 12px under the card or list it adds to. */}
					<Button
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void timelineRef.current?.addAudio()}
						className="-mt-1 w-full min-w-0"
					>
						<Plus className="size-4 shrink-0" />
						<span className="min-w-0 truncate">
							{tSettings("audio.addFile", "Add audio file")}
						</span>
					</Button>
				</InspectorGroup>
			</InspectorStack>
		</InspectorPanel>
	);
}
