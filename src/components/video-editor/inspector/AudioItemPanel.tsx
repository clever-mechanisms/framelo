import { useCallback } from "react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { AUDIO_FADE_MAX_MS, clampAudioFadeMs } from "@/lib/scene/model/audioTypes";
import { useEditingController } from "../controllers/editorControllers";
import { DeleteItemButton, InspectorGroup, ResetButton } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { useEditorTimeline } from "../state/editorStore";
import { InspectorBreadcrumb } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import type { InspectorItemPanelProps } from "./inspectorItem";

const AUDIO_FADE_MAX_SEC = AUDIO_FADE_MAX_MS / 1000;
const formatSeconds = (seconds: number) => `${seconds.toFixed(1)}s`;

/** The selected music or sound file: its volume, loudness, and fade ramps. */
export function AudioItemPanel({ item, onBack }: InspectorItemPanelProps<"audio">) {
	const { handleAudioVolumeChange, handleAudioNormalizeChange, handleAudioDelete } =
		useEditingController().audioCommands;
	const { update } = useEditorTimeline();
	const tSettings = useScopedT("settings");
	const { t } = useI18n();

	const handleFadeChange = useCallback(
		(edge: "fadeInMs" | "fadeOutMs", seconds: number) => {
			if (!Number.isFinite(seconds)) return;
			const nextMs = clampAudioFadeMs(seconds * 1000);
			update("audioRegions", (current) =>
				current.map((region) =>
					region.id === item.id ? { ...region, [edge]: nextMs } : region,
				),
			);
		},
		[item.id, update],
	);

	const handleReset = useCallback(() => {
		handleAudioVolumeChange(1);
		handleAudioNormalizeChange(false);
		update("audioRegions", (current) =>
			current.map((region) =>
				region.id === item.id ? { ...region, fadeInMs: 0, fadeOutMs: 0 } : region,
			),
		);
	}, [handleAudioNormalizeChange, handleAudioVolumeChange, item.id, update]);

	const fadeInSec = clampAudioFadeMs(item.region.fadeInMs) / 1000;
	const fadeOutSec = clampAudioFadeMs(item.region.fadeOutMs) / 1000;

	return (
		<InspectorPanel
			tab="audio-item"
			header={<InspectorBreadcrumb item={item} onBack={onBack} />}
			footer={
				<DeleteItemButton
					label={tSettings("audio.deleteRegion", "Delete audio")}
					onClick={() => handleAudioDelete(item.id)}
				/>
			}
		>
			<InspectorGroup
				title={tSettings("audio.sound", "Sound")}
				action={
					<ResetButton label={t("common.actions.reset", "Reset")} onClick={handleReset} />
				}
			>
				<SliderControl
					label={tSettings("audio.volume", "Volume")}
					value={item.region.volume}
					min={0}
					max={1}
					step={0.01}
					onChange={(v) => handleAudioVolumeChange(v)}
					formatValue={(v) => `${Math.round(v * 100)}%`}
				/>
				<ToggleRow
					label={tSettings("audio.evenOutLoudness", "Even out loudness")}
					checked={Boolean(item.region.normalize)}
					onCheckedChange={(v) => handleAudioNormalizeChange(v)}
				/>
				<SliderControl
					label={tSettings("audio.fadeIn", "Fade in")}
					value={fadeInSec}
					min={0}
					max={AUDIO_FADE_MAX_SEC}
					step={0.1}
					onChange={(seconds) => handleFadeChange("fadeInMs", seconds)}
					formatValue={formatSeconds}
				/>
				<SliderControl
					label={tSettings("audio.fadeOut", "Fade out")}
					value={fadeOutSec}
					min={0}
					max={AUDIO_FADE_MAX_SEC}
					step={0.1}
					onChange={(seconds) => handleFadeChange("fadeOutMs", seconds)}
					formatValue={formatSeconds}
				/>
			</InspectorGroup>
		</InspectorPanel>
	);
}
