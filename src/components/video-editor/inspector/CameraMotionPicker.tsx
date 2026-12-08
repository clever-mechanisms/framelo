import { Description } from "@heroui/react";
import { useMemo } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import {
	CURSOR_MOTION_PRESETS,
	type CursorMotionPresetId,
	getMatchingCursorMotionPresetId,
} from "@/lib/scene/cursor/cursorMotionPresets";
import { HINT_CLASS } from "../controls/primitives";
import { useSceneGroup } from "../state/editorStore";
import { MOTION_PRESET_ORDER } from "./cursorConstants";

/** A motion preset, or "custom" when the video's motion values match none of them. */
export type CameraMotionChoice = CursorMotionPresetId | "custom";

type TSettings = (key: string, fallback?: string) => string;

const MOTION_FALLBACKS: Record<CameraMotionChoice, { label: string; description: string }> = {
	focused: {
		label: "Focused",
		description: "Quick, snappy moves for demos and walkthroughs.",
	},
	smooth: {
		label: "Smooth",
		description: "Slower, gentler moves for presentations and polished videos.",
	},
	custom: {
		label: "Custom",
		description: "Your own timing. Change it under Fine-tune timing.",
	},
};

/** The name of a camera motion choice, e.g. "Focused". */
export function getCameraMotionLabel(tSettings: TSettings, choice: CameraMotionChoice) {
	return tSettings(`zoom.motion.${choice}.label`, MOTION_FALLBACKS[choice].label);
}

/** Zoom motion: Focused / Smooth / Custom, with a one-line description of the choice. */
export function CameraMotionPicker({
	value,
	onChange,
	tSettings,
}: {
	value: CameraMotionChoice;
	onChange: (choice: CameraMotionChoice) => void;
	tSettings: TSettings;
}) {
	const choices: CameraMotionChoice[] = [...MOTION_PRESET_ORDER, "custom"];
	return (
		<div className="flex flex-col gap-2">
			<ChoiceGroup
				aria-label={tSettings("zoom.cameraMotion", "Zoom motion")}
				variant="segmented"
				value={value}
				onValueChange={(next) => onChange(next as CameraMotionChoice)}
			>
				{choices.map((choice) => (
					<ChoiceItem key={choice} value={choice}>
						<span className="min-w-0 truncate">
							{getCameraMotionLabel(tSettings, choice)}
						</span>
					</ChoiceItem>
				))}
			</ChoiceGroup>
			<Description className={HINT_CLASS} data-camera-motion-description>
				{tSettings(`zoom.motion.${value}.description`, MOTION_FALLBACKS[value].description)}
			</Description>
		</div>
	);
}

/**
 * The motion preset matching the current values (null when they match none, shown as
 * "Custom"), and a function applying a preset. A preset sets the zoom camera's zoom-in and
 * zoom-out durations and the cursor's size, smoothing, spring and click bounce; the Zoom tab
 * and the selected zoom share it.
 */
export function useMotionPreset() {
	const camera = useSceneGroup("camera");
	const cursor = useSceneGroup("cursor");
	const { zoomInDurationMs, zoomOutDurationMs } = camera.value;
	const {
		size: cursorSize,
		smoothing: cursorSmoothing,
		springStiffnessMultiplier: cursorSpringStiffnessMultiplier,
		springDampingMultiplier: cursorSpringDampingMultiplier,
		springMassMultiplier: cursorSpringMassMultiplier,
		clickBounce: cursorClickBounce,
		clickBounceDuration: cursorClickBounceDuration,
	} = cursor.value;
	const activePresetId = useMemo(
		() =>
			getMatchingCursorMotionPresetId({
				zoomInDurationMs,
				zoomOutDurationMs,
				cursorSize,
				cursorSmoothing,
				cursorSpringStiffnessMultiplier,
				cursorSpringDampingMultiplier,
				cursorSpringMassMultiplier,
				cursorClickBounce,
				cursorClickBounceDuration,
			}),
		[
			cursorClickBounce,
			cursorClickBounceDuration,
			cursorSize,
			cursorSmoothing,
			cursorSpringDampingMultiplier,
			cursorSpringMassMultiplier,
			cursorSpringStiffnessMultiplier,
			zoomInDurationMs,
			zoomOutDurationMs,
		],
	);

	const applyPreset = (presetId: CursorMotionPresetId) => {
		const preset = CURSOR_MOTION_PRESETS[presetId];
		camera.onChange({
			zoomInDurationMs: preset.zoomInDurationMs,
			zoomOutDurationMs: preset.zoomOutDurationMs,
		});
		cursor.onChange({
			size: preset.cursorSize,
			smoothing: preset.cursorSmoothing,
			springStiffnessMultiplier: preset.cursorSpringStiffnessMultiplier,
			springDampingMultiplier: preset.cursorSpringDampingMultiplier,
			springMassMultiplier: preset.cursorSpringMassMultiplier,
			clickBounce: preset.cursorClickBounce,
			clickBounceDuration: preset.cursorClickBounceDuration,
		});
	};

	return { activePresetId, applyPreset };
}
