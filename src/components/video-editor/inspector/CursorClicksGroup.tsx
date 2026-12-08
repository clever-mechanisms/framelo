import { Description, Label } from "@heroui/react";
import { useId, useState } from "react";
import { ColorControl, ColorPalette } from "@/components/ui/color-picker";
import { useScopedT } from "@/contexts/I18nContext";
import { DEFAULT_CURSOR_CLICK_BOUNCE } from "@/lib/scene/model/cursor";
import { FineTune } from "../controls/FineTune";
import { HINT_CLASS, InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import type { SceneGroupProp } from "../state/useAppearanceState";
import { CursorClickEffectCards } from "./clickEffectCards";
import { CLICK_EFFECT_COLOR_OPTIONS, formatCursorMultiplier } from "./cursorConstants";

export type CursorClickSettingsProps = { cursor: SceneGroupProp<"cursor"> };

/** The click effect's color, size, opacity and duration (only shown while an effect is on). */
function ClickEffectStyleFields({ cursor }: CursorClickSettingsProps) {
	const {
		clickEffectColor: cursorClickEffectColor,
		clickEffectScale: cursorClickEffectScale,
		clickEffectOpacity: cursorClickEffectOpacity,
		clickEffectDurationMs: cursorClickEffectDurationMs,
	} = cursor.value;
	const tSettings = useScopedT("settings");
	const effectColorLabelId = useId();
	return (
		<>
			<div className="grid gap-2">
				<Label id={effectColorLabelId} className="text-xs font-medium">
					{tSettings("cursor.effectColor", "Effect color")}
				</Label>
				<fieldset
					aria-labelledby={effectColorLabelId}
					className="flex min-w-auto flex-col gap-3"
				>
					<ColorPalette
						// All eight colors in one evenly spaced row.
						className="flex-nowrap justify-between gap-0 [&>*]:size-7"
						color={cursorClickEffectColor}
						colors={CLICK_EFFECT_COLOR_OPTIONS}
						onChange={({ hex }) => cursor.onChange({ clickEffectColor: hex })}
					/>
					<ColorControl
						label={tSettings("cursor.customEffectColor", "Custom effect color")}
						value={cursorClickEffectColor}
						onChange={(color) => cursor.onChange({ clickEffectColor: color })}
					/>
				</fieldset>
			</div>
			<SliderControl
				label={tSettings("cursor.effectSize", "Effect size")}
				value={cursorClickEffectScale}
				min={0.5}
				max={2}
				step={0.05}
				onChange={(v) => cursor.onChange({ clickEffectScale: v })}
				formatValue={formatCursorMultiplier}
			/>
			<SliderControl
				label={tSettings("cursor.effectOpacity", "Effect opacity")}
				value={cursorClickEffectOpacity}
				min={0}
				max={1}
				step={0.01}
				onChange={(v) => cursor.onChange({ clickEffectOpacity: v })}
				formatValue={(v) => `${Math.round(v * 100)}%`}
			/>
			<SliderControl
				label={tSettings("cursor.effectDuration", "Effect duration")}
				value={cursorClickEffectDurationMs}
				min={120}
				max={1200}
				step={10}
				onChange={(v) => cursor.onChange({ clickEffectDurationMs: v })}
				formatValue={(v) => `${Math.round(v)} ms`}
			/>
		</>
	);
}

/** What a click looks like: the effect, bounce and press-down, with their styling under Fine-tune. */
export function CursorClicksGroup({
	className,
	cursor,
}: CursorClickSettingsProps & { className: string }) {
	const {
		clickEffect: cursorClickEffect,
		clickEffectColor: cursorClickEffectColor,
		clickBounce: cursorClickBounce,
		clickBounceDuration: cursorClickBounceDuration,
		pressShrink: cursorPressShrink,
	} = cursor.value;
	const tSettings = useScopedT("settings");
	// The last bounce strength, so turning "Bounce on click" back on restores it.
	const [lastBounce, setLastBounce] = useState(
		cursorClickBounce > 0 ? cursorClickBounce : DEFAULT_CURSOR_CLICK_BOUNCE,
	);

	const handleBounceStrengthChange = (value: number) => {
		if (value > 0) setLastBounce(value);
		cursor.onChange({ clickBounce: value });
	};

	return (
		<InspectorGroup className={className} title={tSettings("cursor.clicks", "Clicks")}>
			<CursorClickEffectCards
				label={tSettings("cursor.clickEffect", "Click effect")}
				activeEffectId={cursorClickEffect}
				effectColor={cursorClickEffectColor}
				onApply={(effectId) => cursor.onChange({ clickEffect: effectId })}
				tSettings={tSettings}
			/>
			<ToggleRow
				label={tSettings("cursor.bounce", "Bounce on click")}
				checked={cursorClickBounce > 0}
				onCheckedChange={(enabled) =>
					cursor.onChange({ clickBounce: enabled ? lastBounce : 0 })
				}
				description={tSettings(
					"cursor.bounceDescription",
					"The cursor dips briefly on each click.",
				)}
			/>
			<ToggleRow
				label={tSettings("cursor.pressShrink", "Press down on click")}
				checked={cursorPressShrink}
				onCheckedChange={(enabled) => cursor.onChange({ pressShrink: enabled })}
				description={tSettings(
					"cursor.pressShrinkDescription",
					"The cursor shrinks just before each click and grows back on release.",
				)}
			/>
			<FineTune
				id="cursor.clicks"
				label={tSettings("fineTune.cursorClicks", "Fine-tune clicks")}
			>
				{/* Only what is on gets styled: effect styling needs an effect, bounce speed needs a bounce. */}
				{cursorClickEffect === "none" ? (
					<Description className={HINT_CLASS}>
						{tSettings(
							"cursor.effectStyleHint",
							"Pick a click effect above to change its color, size, opacity and duration.",
						)}
					</Description>
				) : (
					<ClickEffectStyleFields cursor={cursor} />
				)}
				<SliderControl
					label={tSettings("cursor.bounceStrength", "Bounce strength")}
					value={cursorClickBounce}
					min={0}
					max={5}
					step={0.05}
					onChange={handleBounceStrengthChange}
					formatValue={(v) =>
						v <= 0 ? tSettings("effects.off", "Off") : formatCursorMultiplier(v)
					}
				/>
				{cursorClickBounce > 0 ? (
					<SliderControl
						label={tSettings("cursor.bounceSpeed", "Bounce speed")}
						value={cursorClickBounceDuration}
						min={60}
						max={500}
						step={5}
						onChange={(v) => cursor.onChange({ clickBounceDuration: v })}
						formatValue={(v) => `${Math.round(v)} ms`}
					/>
				) : null}
			</FineTune>
		</InspectorGroup>
	);
}
