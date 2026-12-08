import { Description } from "@heroui/react";
import { useScopedT } from "@/contexts/I18nContext";
import { fromCursorSwaySliderValue, toCursorSwaySliderValue } from "@/lib/scene/cursor/cursorSway";
import {
	CURSOR_FREEZE_AT_END_MAX_SECONDS,
	CURSOR_IDLE_MAX_DELAY_MS,
	CURSOR_IDLE_MIN_DELAY_MS,
} from "@/lib/scene/cursor/cursorVisibility";
import { DEFAULT_CURSOR_MOTION_BLUR } from "@/lib/scene/model/cursor";
import { FineTune } from "../controls/FineTune";
import { HINT_CLASS, InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import type { SceneGroupProp } from "../state/useAppearanceState";
import { formatCursorMultiplier } from "./cursorConstants";

export type CursorMovementSettingsProps = { cursor: SceneGroupProp<"cursor"> };

const formatSeconds = (value: number) => `${value.toFixed(1)} s`;

function SpringSlider({
	label,
	value,
	onChange,
}: {
	label: string;
	value: number;
	onChange: (value: number) => void;
}) {
	return (
		<SliderControl
			label={label}
			value={value}
			min={0.25}
			max={3}
			step={0.01}
			onChange={onChange}
			formatValue={formatCursorMultiplier}
		/>
	);
}

/** How the cursor moves: blur, sway, idle hiding, the end of the video, and spring physics. */
export function CursorMovementGroup({
	className,
	cursor,
}: CursorMovementSettingsProps & { className: string }) {
	const {
		loop: loopCursor,
		motionBlur: cursorMotionBlur,
		sway: cursorSway,
		hideWhenIdle: cursorHideWhenIdle,
		hideWhenIdleDelayMs: cursorHideWhenIdleDelayMs,
		freezeAtEndSeconds: cursorFreezeAtEndSeconds,
		springStiffnessMultiplier: cursorSpringStiffnessMultiplier,
		springDampingMultiplier: cursorSpringDampingMultiplier,
		springMassMultiplier: cursorSpringMassMultiplier,
	} = cursor.value;
	const tSettings = useScopedT("settings");
	return (
		<InspectorGroup className={className} title={tSettings("sections.movement", "Movement")}>
			<ToggleRow
				label={tSettings("cursor.motionBlur", "Motion blur")}
				checked={cursorMotionBlur > 0}
				onCheckedChange={(enabled) =>
					cursor.onChange({ motionBlur: enabled ? DEFAULT_CURSOR_MOTION_BLUR : 0 })
				}
				description={tSettings(
					"cursor.motionBlurDescription",
					"Blurs the cursor while it moves fast.",
				)}
			/>
			<SliderControl
				label={tSettings("cursor.sway", "Sway while moving")}
				value={toCursorSwaySliderValue(cursorSway)}
				min={0}
				max={toCursorSwaySliderValue(2)}
				step={toCursorSwaySliderValue(0.05)}
				onChange={(v) => cursor.onChange({ sway: fromCursorSwaySliderValue(v) })}
				formatValue={(v) =>
					v <= 0 ? tSettings("effects.off", "Off") : formatCursorMultiplier(v)
				}
			/>
			<ToggleRow
				label={tSettings("cursor.hideWhenIdle", "Hide when idle")}
				checked={cursorHideWhenIdle}
				onCheckedChange={(enabled) => cursor.onChange({ hideWhenIdle: enabled })}
				description={tSettings(
					"cursor.hideWhenIdleDescription",
					"Fades the cursor out while it rests.",
				)}
			/>
			{cursorHideWhenIdle ? (
				<SliderControl
					label={tSettings("cursor.hideWhenIdleDelay", "Hide after")}
					value={cursorHideWhenIdleDelayMs / 1000}
					min={CURSOR_IDLE_MIN_DELAY_MS / 1000}
					max={CURSOR_IDLE_MAX_DELAY_MS / 1000}
					step={0.1}
					onChange={(v) => cursor.onChange({ hideWhenIdleDelayMs: Math.round(v * 1000) })}
					formatValue={formatSeconds}
				/>
			) : null}
			<ToggleRow
				label={tSettings("cursor.loop", "Return to start position at the end")}
				checked={loopCursor}
				onCheckedChange={(enabled) => cursor.onChange({ loop: enabled })}
				description={tSettings("cursor.loopDescription", "For videos that loop.")}
			/>
			{/* Looping already moves the cursor back at the end, so holding it still only applies without it. */}
			{loopCursor ? null : (
				<SliderControl
					label={tSettings("cursor.freezeAtEnd", "Hold still at the end")}
					value={cursorFreezeAtEndSeconds}
					min={0}
					max={CURSOR_FREEZE_AT_END_MAX_SECONDS}
					step={0.1}
					onChange={(v) =>
						cursor.onChange({ freezeAtEndSeconds: Math.round(v * 10) / 10 })
					}
					formatValue={(v) =>
						v <= 0 ? tSettings("effects.off", "Off") : formatSeconds(v)
					}
				/>
			)}
			<FineTune
				id="cursor.physics"
				label={tSettings("fineTune.cursorPhysics", "Fine-tune physics")}
			>
				<Description className={HINT_CLASS}>
					{tSettings(
						"cursor.physicsHint",
						"Zoom motion in the Zoom tab also sets these, along with size, smoothing and bounce.",
					)}
				</Description>
				<SpringSlider
					label={tSettings("cursor.stiffness", "Stiffness")}
					value={cursorSpringStiffnessMultiplier}
					onChange={(value) => cursor.onChange({ springStiffnessMultiplier: value })}
				/>
				<SpringSlider
					label={tSettings("cursor.damping", "Damping")}
					value={cursorSpringDampingMultiplier}
					onChange={(value) => cursor.onChange({ springDampingMultiplier: value })}
				/>
				<SpringSlider
					label={tSettings("cursor.mass", "Mass")}
					value={cursorSpringMassMultiplier}
					onChange={(value) => cursor.onChange({ springMassMultiplier: value })}
				/>
			</FineTune>
		</InspectorGroup>
	);
}
