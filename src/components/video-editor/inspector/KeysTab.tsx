// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/KeyboardTab.tsx
import { Label } from "@heroui/react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { ColorControl } from "@/components/ui/color-picker";
import { Keyboard } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import {
	DEFAULT_KEYSTROKE_OVERLAY,
	KEYSTROKE_OVERLAY_LIMITS,
	type KeystrokeOverlayFontWeight,
	type KeystrokeOverlayPosition,
} from "@/lib/keystrokeOverlay";
import { modifierForCode } from "@/lib/keystrokes";
import { getDefaultCaptionFontFamily } from "@/lib/scene/model/captions";
import { useEditingController } from "../controllers/editorControllers";
import { FineTune } from "../controls/FineTune";
import { FontFamilySelect } from "../controls/FontFamilySelect";
import {
	FieldRow,
	InspectorEmptyState,
	InspectorGroup,
	InspectorStack,
	SEGMENT_ITEM_CLASS,
	ShowSwitchHeaderActions,
	switchedOffGroupClass,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { useSceneGroup } from "../state/editorStore";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { getInspectorTabLabel } from "./inspectorTabs";

const POSITION_OPTIONS: Array<{ value: KeystrokeOverlayPosition; key: string; label: string }> = [
	{ value: "top-left", key: "positionTopLeft", label: "Top left" },
	{ value: "top-center", key: "positionTop", label: "Top" },
	{ value: "top-right", key: "positionTopRight", label: "Top right" },
	{ value: "bottom-left", key: "positionBottomLeft", label: "Bottom left" },
	{ value: "bottom-center", key: "positionBottom", label: "Bottom" },
	{ value: "bottom-right", key: "positionBottomRight", label: "Bottom right" },
];

const WEIGHT_OPTIONS: Array<{ value: KeystrokeOverlayFontWeight; key: string; label: string }> = [
	{ value: 400, key: "weightRegular", label: "Regular" },
	{ value: 500, key: "weightMedium", label: "Medium" },
	{ value: 700, key: "weightBold", label: "Bold" },
];

const formatMs = (value: number) => `${Math.round(value)} ms`;

/** Keys tab: the keystroke overlay (keys pressed while recording, shown on the video). */
export function KeysTab() {
	const { value: settings, onChange: update } = useSceneGroup("keystrokeOverlay");
	// The keys recorded with the video (Preferences > Recording > Record keystrokes).
	const recordedKeystrokes = useEditingController().keystrokes;
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const dimmed = switchedOffGroupClass(!settings.enabled);
	const fontLabel = tSettings("keystrokes.font", "Font");
	const defaultFontFamily = getDefaultCaptionFontFamily();
	const pressCount = recordedKeystrokes.filter(
		(event) => event.type === "down" && !modifierForCode(event.code),
	).length;
	const limits = KEYSTROKE_OVERLAY_LIMITS;

	return (
		<InspectorPanel
			tab="keys"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "keys")}
					actions={
						<ShowSwitchHeaderActions
							resetLabel={t("common.actions.reset", "Reset")}
							onReset={() =>
								update({ ...DEFAULT_KEYSTROKE_OVERLAY, enabled: settings.enabled })
							}
							showLabel={tSettings("inspector.showSwitch", "Show")}
							showAriaLabel={tSettings("keystrokes.show", "Show keystrokes")}
							checked={settings.enabled}
							onCheckedChange={(enabled) => update({ enabled })}
						/>
					}
				/>
			}
		>
			<InspectorStack>
				{/* The footage card recipe (Camera tab): the tile tints once keys were recorded. */}
				<output className="block">
					<InspectorEmptyState
						icon={Keyboard}
						active={pressCount > 0}
						description={
							pressCount === 0
								? tSettings(
										"keystrokes.none",
										"No keystrokes were recorded with this video. Turn on Record keystrokes in Preferences > Recording, then record again.",
									)
								: tSettings(
										"keystrokes.count",
										"Key presses recorded: {{count}}. Recording shortcuts set in Preferences are never shown.",
										{ count: pressCount },
									)
						}
					/>
				</output>

				<InspectorGroup
					className={dimmed}
					title={tSettings("keystrokes.textGroup", "Text")}
				>
					<FieldRow label={fontLabel}>
						<FontFamilySelect
							label={fontLabel}
							value={settings.fontFamily || defaultFontFamily}
							onChange={(fontFamily) =>
								update({
									fontFamily: fontFamily === defaultFontFamily ? "" : fontFamily,
								})
							}
							defaultOption={{
								value: defaultFontFamily,
								label: tSettings("keystrokes.defaultFont", "Default"),
							}}
						/>
					</FieldRow>
					<SliderControl
						label={tSettings("keystrokes.size", "Size")}
						value={settings.size}
						min={limits.size.min}
						max={limits.size.max}
						step={1}
						onChange={(size) => update({ size })}
						formatValue={(value) => `${Math.round(value)}`}
					/>
					{/* Three short weights in one row: the segmented track (RULES.md "Choices"). */}
					<div className="flex flex-col gap-2">
						<Label className="text-xs font-medium">
							{tSettings("keystrokes.weight", "Weight")}
						</Label>
						<ChoiceGroup
							variant="segmented"
							aria-label={tSettings("keystrokes.weight", "Weight")}
							value={String(settings.fontWeight)}
							onValueChange={(value) =>
								update({ fontWeight: Number(value) as KeystrokeOverlayFontWeight })
							}
						>
							{WEIGHT_OPTIONS.map((option) => (
								<ChoiceItem key={option.value} value={String(option.value)}>
									{tSettings(`keystrokes.${option.key}`, option.label)}
								</ChoiceItem>
							))}
						</ChoiceGroup>
					</div>
					<FieldRow label={tSettings("keystrokes.color", "Color")}>
						<ColorControl
							compact
							label={tSettings("keystrokes.textColor", "Text color")}
							value={settings.textColor}
							onChange={(color) => update({ textColor: color.slice(0, 7) })}
						/>
					</FieldRow>
				</InspectorGroup>

				<InspectorGroup className={dimmed} title={tSettings("keystrokes.boxGroup", "Box")}>
					<FieldRow label={tSettings("keystrokes.background", "Background")}>
						<ColorControl
							compact
							label={tSettings("keystrokes.backgroundColor", "Background color")}
							value={settings.backgroundColor}
							onChange={(color) => update({ backgroundColor: color.slice(0, 7) })}
						/>
					</FieldRow>
					<SliderControl
						label={tSettings("keystrokes.opacity", "Opacity")}
						value={settings.backgroundOpacity}
						min={limits.backgroundOpacity.min}
						max={limits.backgroundOpacity.max}
						step={1}
						onChange={(backgroundOpacity) => update({ backgroundOpacity })}
						formatValue={(value) => `${Math.round(value)}%`}
					/>
					<div className="flex flex-col gap-2">
						<Label className="text-xs font-medium">
							{tSettings("keystrokes.position", "Position")}
						</Label>
						<ChoiceGroup
							aria-label={tSettings("keystrokes.position", "Position")}
							value={settings.position}
							onValueChange={(value) =>
								update({ position: value as KeystrokeOverlayPosition })
							}
							className="grid grid-cols-3 gap-2"
						>
							{POSITION_OPTIONS.map((option) => (
								<ChoiceItem
									key={option.value}
									value={option.value}
									className={SEGMENT_ITEM_CLASS}
								>
									{tSettings(`keystrokes.${option.key}`, option.label)}
								</ChoiceItem>
							))}
						</ChoiceGroup>
					</div>
				</InspectorGroup>

				<InspectorGroup
					className={dimmed}
					title={tSettings("keystrokes.keysGroup", "Keys shown")}
				>
					<ToggleRow
						label={tSettings("keystrokes.shortcuts", "Shortcuts")}
						description={tSettings(
							"keystrokes.shortcutsDescription",
							"Key combinations such as ⌘K.",
						)}
						checked={settings.showShortcuts}
						onCheckedChange={(showShortcuts) => update({ showShortcuts })}
					/>
					<ToggleRow
						label={tSettings("keystrokes.specialKeys", "Special keys")}
						description={tSettings(
							"keystrokes.specialKeysDescription",
							"Enter, Tab, Escape and the arrow keys, as symbols.",
						)}
						checked={settings.showSpecialKeys}
						onCheckedChange={(showSpecialKeys) => update({ showSpecialKeys })}
					/>
					<ToggleRow
						label={tSettings("keystrokes.uppercase", "Uppercase")}
						checked={settings.uppercase}
						onCheckedChange={(uppercase) => update({ uppercase })}
					/>
					<FineTune
						id="keystrokes.timing"
						label={tSettings("keystrokes.timing", "Fine-tune timing")}
					>
						<SliderControl
							label={tSettings("keystrokes.fade", "Fade")}
							value={settings.fadeDurationMs}
							min={limits.fadeDurationMs.min}
							max={limits.fadeDurationMs.max}
							step={10}
							onChange={(fadeDurationMs) => update({ fadeDurationMs })}
							formatValue={formatMs}
						/>
						<SliderControl
							label={tSettings("keystrokes.linger", "Stay on screen")}
							value={settings.lingerDurationMs}
							min={limits.lingerDurationMs.min}
							max={limits.lingerDurationMs.max}
							step={50}
							onChange={(lingerDurationMs) => update({ lingerDurationMs })}
							formatValue={formatMs}
						/>
						<SliderControl
							label={tSettings("keystrokes.grouping", "Join keys within")}
							value={settings.groupingThresholdMs}
							min={limits.groupingThresholdMs.min}
							max={limits.groupingThresholdMs.max}
							step={10}
							onChange={(groupingThresholdMs) => update({ groupingThresholdMs })}
							formatValue={formatMs}
						/>
					</FineTune>
				</InspectorGroup>
			</InspectorStack>
		</InspectorPanel>
	);
}
