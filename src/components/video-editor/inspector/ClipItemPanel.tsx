import { useMemo } from "react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { useClipAudioReset } from "../audio/useClipAudioReset";
import { useEditingController } from "../controllers/editorControllers";
import {
	DeleteItemButton,
	HINT_CLASS,
	InspectorGroup,
	InspectorStack,
	ResetButton,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { useEditorTimeline } from "../state/editorStore";
import { getPreviewPlaybackRateRange } from "../videoPlayback/playbackRate";
import { InspectorBreadcrumb } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import type { InspectorItemPanelProps } from "./inspectorItem";

const formatSpeed = (value: number) => `${Number(value.toFixed(2))}×`;

/** The line under the speed slider: how the clip plays at `speed`. */
function speedHint(
	tSettings: ReturnType<typeof useScopedT>,
	speed: number,
	unsupported: boolean,
): string {
	if (unsupported) {
		const reason = tSettings("speed.unsupported", "Not supported for preview on this device");
		return `${formatSpeed(speed)} — ${reason}`;
	}
	if (speed === 1) return tSettings("speed.normalHint", "Plays at normal speed.");
	if (speed > 1) {
		return tSettings("speed.fasterHint", "Plays {{speed}} faster than it was recorded.", {
			speed: formatSpeed(speed),
		});
	}
	return tSettings("speed.slowerHint", "Plays slower than it was recorded ({{speed}}).", {
		speed: formatSpeed(speed),
	});
}

/** The selected clip: how fast it plays and whether its sound plays. */
export function ClipItemPanel({ item, onBack }: InspectorItemPanelProps<"clip">) {
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const { clipCommands } = useEditingController();
	const { edit, update } = useEditorTimeline();
	const { hasClipAudioOverrides, onResetClipAudio } = useClipAudioReset({
		selectedClipId: item.id,
		sourceAudioTrackSettingsByClip: edit.sourceAudioTrackSettingsByClip,
		defaultSourceAudioTrackSettings: edit.defaultSourceAudioTrackSettings,
		update,
	});
	const clipSpeedRange = useMemo(getPreviewPlaybackRateRange, []);
	const { speed } = item.region;
	const unsupported = speed < clipSpeedRange.min || speed > clipSpeedRange.max;
	return (
		<InspectorPanel
			tab="clip-item"
			header={<InspectorBreadcrumb item={item} onBack={onBack} />}
			footer={
				<DeleteItemButton
					label={tSettings("clip.delete", "Delete clip")}
					onClick={() => clipCommands.handleClipDelete(item.id)}
				/>
			}
		>
			<InspectorStack>
				<InspectorGroup>
					<SliderControl
						label={tSettings("speed.label", "Speed")}
						value={Math.min(clipSpeedRange.max, Math.max(clipSpeedRange.min, speed))}
						min={clipSpeedRange.min}
						max={clipSpeedRange.max}
						step={0.25}
						onChange={(value) => clipCommands.handleClipSpeedChange(value)}
						formatValue={formatSpeed}
					/>
					{/* The hint reads the slider's value, so it sits close under it. */}
					<output className={cn(HINT_CLASS, "-mt-2 block")}>
						{speedHint(tSettings, speed, unsupported)}
					</output>
				</InspectorGroup>
				<InspectorGroup
					title={tSettings("clip.sound", "Sound")}
					action={
						hasClipAudioOverrides ? (
							<ResetButton
								label={t("common.actions.reset", "Reset")}
								ariaLabel={tSettings(
									"clip.resetAudioSettings",
									"Reset audio settings",
								)}
								onClick={onResetClipAudio}
							/>
						) : undefined
					}
				>
					<ToggleRow
						label={tSettings("clip.mute", "Mute clip")}
						checked={item.region.muted ?? false}
						onCheckedChange={(muted) => clipCommands.handleClipMutedChange(muted)}
					/>
				</InspectorGroup>
			</InspectorStack>
		</InspectorPanel>
	);
}
