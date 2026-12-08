import { Description, Label } from "@heroui/react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import {
	MIC_NOISE_REMOVAL_LEVELS,
	type MicNoiseRemovalLevel,
	normalizeMicNoiseRemoval,
} from "@/lib/voiceCleanup";
import type { MicNoiseRemovalState } from "../audio/micNoiseRemoval";
import { HINT_CLASS, SEGMENT_ITEM_CLASS } from "../controls/primitives";

type TSettings = (key: string, fallback?: string) => string;

const LEVEL_LABELS: Record<MicNoiseRemovalLevel, string> = {
	off: "Off",
	light: "Light",
	balanced: "Balanced",
	strong: "Strong",
};

function describeState(tSettings: TSettings, state: MicNoiseRemovalState): string {
	switch (state.status) {
		case "processing":
			return `${tSettings("audio.voiceCleanup.processing", "Cleaning up the microphone…")} ${Math.round(state.progress * 100)}%`;
		case "skipped":
			return tSettings(
				"audio.voiceCleanup.skipped",
				"No pause to learn the background noise from, so the microphone is left as recorded.",
			);
		case "unsupported":
			return tSettings(
				"audio.voiceCleanup.unsupported",
				"Not available: this copy of FFmpeg cannot clean audio. The microphone is left as recorded.",
			);
		case "error":
			return tSettings(
				"audio.voiceCleanup.error",
				"Could not clean up the microphone. The original sound is used.",
			);
		case "muted":
			return tSettings(
				"audio.voiceCleanup.muted",
				"The microphone is turned down too far to clean up.",
			);
		default:
			return tSettings(
				"audio.voiceCleanup.description",
				"Removes steady background noise such as fans and hum from the microphone. The original recording is kept.",
			);
	}
}

/** Audio tab: "Clean up voice" Off / Light / Balanced / Strong for the mic track. */
export function VoiceCleanupControl({
	value,
	state,
	onChange,
	tSettings,
}: {
	value: MicNoiseRemovalLevel;
	state: MicNoiseRemovalState;
	onChange: (level: MicNoiseRemovalLevel) => void;
	tSettings: TSettings;
}) {
	const label = tSettings("audio.voiceCleanup.label", "Clean up voice");
	if (state.status === "no-mic") {
		return (
			<div className="flex flex-col gap-0.5">
				<Label className="text-xs font-medium">{label}</Label>
				<Description className={HINT_CLASS}>
					{tSettings(
						"audio.voiceCleanup.noMic",
						"Needs its own microphone track. This recording has none, or its microphone is mixed with other sound.",
					)}
				</Description>
			</div>
		);
	}
	return (
		<div className="flex flex-col gap-2" data-voice-cleanup={state.status}>
			<Label className="text-xs font-medium">{label}</Label>
			<ChoiceGroup
				aria-label={label}
				value={value}
				onValueChange={(next) => onChange(normalizeMicNoiseRemoval(next))}
				// Two columns: "Ausgewogen" or "Équilibré" do not fit a quarter of the panel.
				className="grid grid-cols-2 gap-2"
			>
				{MIC_NOISE_REMOVAL_LEVELS.map((level) => (
					<ChoiceItem key={level} value={level} className={SEGMENT_ITEM_CLASS}>
						{tSettings(`audio.voiceCleanup.levels.${level}`, LEVEL_LABELS[level])}
					</ChoiceItem>
				))}
			</ChoiceGroup>
			<Description className={HINT_CLASS} aria-live="polite">
				{describeState(tSettings, state)}
			</Description>
		</div>
	);
}
