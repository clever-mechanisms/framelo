import { Label, ToggleButton } from "@heroui/react";
import type { CSSProperties } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { ColorControl } from "@/components/ui/color-picker";
import { useScopedT } from "@/contexts/I18nContext";
import {
	applyCaptionStylePreset,
	CAPTION_STYLE_PRESETS,
	type CaptionStylePreset,
	captionHexToRgba,
	getCaptionWordVisualState,
	matchCaptionStylePreset,
} from "@/lib/scene/captions/captionStyle";
import type {
	AutoCaptionAnimation,
	AutoCaptionSettings,
	CaptionFontWeight,
	CaptionHighlightMode,
	CaptionVerticalPosition,
} from "@/lib/scene/model/captions";
import { getDefaultCaptionFontFamily } from "@/lib/scene/model/captions";
import { cn } from "@/lib/utils";
import { FineTune } from "../controls/FineTune";
import { FontFamilySelect } from "../controls/FontFamilySelect";
import {
	FieldRow,
	InspectorGroup,
	SEGMENT_ITEM_CLASS,
	switchedOffGroupClass,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { WALLPAPER_TILE_CLASS, WALLPAPER_TILE_SELECTED_CLASS } from "../controls/WallpaperGrid";

const PRESET_PREVIEW_SCENE = "linear-gradient(160deg, #3b4252 0%, #1f232b 100%)";

const CAPTION_PRESET_LABELS: Record<CaptionStylePreset["id"], string> = {
	cleanBox: "Clean Box",
	boldSocial: "Bold Social",
	minimalShadow: "Minimal Shadow",
	glassPill: "Glass Pill",
	cinema: "Cinema",
	karaoke: "Karaoke",
};

const CAPTION_WEIGHT_OPTIONS: Array<{
	value: CaptionFontWeight;
	key: string;
	label: string;
}> = [
	{ value: 400, key: "weightRegular", label: "Regular" },
	{ value: 600, key: "weightSemibold", label: "Semibold" },
	{ value: 700, key: "weightBold", label: "Bold" },
	{ value: 800, key: "weightHeavy", label: "Extra bold" },
];

const CAPTION_POSITION_OPTIONS: Array<{
	value: CaptionVerticalPosition;
	key: string;
	label: string;
}> = [
	{ value: "bottom", key: "positionBottom", label: "Bottom" },
	{ value: "middle", key: "positionMiddle", label: "Middle" },
	{ value: "top", key: "positionTop", label: "Top" },
];

const CAPTION_HIGHLIGHT_OPTIONS: Array<{
	value: CaptionHighlightMode;
	key: string;
	label: string;
}> = [
	{ value: "none", key: "highlightNone", label: "Off" },
	{ value: "color", key: "highlightColorMode", label: "Color" },
	{ value: "pill", key: "highlightPill", label: "Pill" },
	{ value: "scale", key: "highlightScale", label: "Scale" },
];

const CAPTION_ANIMATION_OPTIONS: Array<{
	value: AutoCaptionAnimation;
	key: string;
	label: string;
}> = [
	{ value: "none", key: "animationNone", label: "None" },
	{ value: "fade", key: "animationFade", label: "Fade" },
	{ value: "rise", key: "animationRise", label: "Rise" },
	{ value: "pop", key: "animationPop", label: "Pop" },
];

type CaptionStyleGroupProps = {
	className: string;
	settings: AutoCaptionSettings;
	update: (partial: Partial<AutoCaptionSettings>) => void;
};

function presetBoxStyle(preset: CaptionStylePreset): CSSProperties {
	const { style } = preset;
	const hasBox = style.backgroundOpacity > 0;
	return {
		backgroundColor: hasBox
			? captionHexToRgba(style.backgroundColor, style.backgroundOpacity)
			: "transparent",
		borderRadius: hasBox ? `${Math.min(12, Math.round(style.boxRadius * 0.4))}px` : undefined,
		padding: hasBox ? "2px 7px" : "0 2px",
		fontWeight: style.fontWeight,
		textTransform: style.uppercase ? "uppercase" : undefined,
	};
}

function presetWordEffectStyle(preset: CaptionStylePreset): CSSProperties {
	const { style } = preset;
	return {
		WebkitTextStroke:
			style.strokeWidth > 0
				? `${Math.max(1, style.strokeWidth * 0.65)}px ${style.strokeColor}`
				: undefined,
		paintOrder: style.strokeWidth > 0 ? "stroke fill" : undefined,
		textShadow: style.textShadow ? "0 1px 2px rgba(0, 0, 0, 0.85)" : undefined,
	};
}

function CaptionPresetPreview({ preset, label }: { preset: CaptionStylePreset; label: string }) {
	const words = label.split(/\s+/).filter(Boolean);
	const activeIndex = words.length - 1;
	const wordEffect = presetWordEffectStyle(preset);

	return (
		<span
			className="relative inline-flex max-w-full items-center justify-center gap-1 truncate text-xs leading-snug"
			style={presetBoxStyle(preset)}
		>
			{words.map((word, index) => {
				const state = index === activeIndex ? "active" : "spoken";
				const visual = getCaptionWordVisualState(preset.style, state);
				return (
					<span
						key={`${preset.id}-${index}-${word}`}
						style={{
							color: visual.color,
							opacity: visual.opacity,
							backgroundColor: visual.pillBackgroundColor ?? undefined,
							borderRadius: visual.pillBackgroundColor ? "4px" : undefined,
							padding: visual.pillBackgroundColor ? "0 3px" : undefined,
							transform: visual.scale !== 1 ? `scale(${visual.scale})` : undefined,
							...wordEffect,
						}}
					>
						{word}
					</span>
				);
			})}
		</span>
	);
}

function CaptionPresetStrip({ className, settings, update }: CaptionStyleGroupProps) {
	const tSettings = useScopedT("settings");
	const selectedPresetId = matchCaptionStylePreset(settings);

	return (
		<InspectorGroup
			className={className}
			title={tSettings("captions.presetsGroup", "Style presets")}
		>
			<div className="grid grid-cols-2 gap-2" data-caption-presets>
				{CAPTION_STYLE_PRESETS.map((preset) => {
					const name = tSettings(
						`captions.presets.${preset.id}`,
						CAPTION_PRESET_LABELS[preset.id],
					);
					const selected = selectedPresetId === preset.id;
					return (
						<ToggleButton
							key={preset.id}
							isSelected={selected}
							onPress={() => update(applyCaptionStylePreset(settings, preset.id))}
							aria-label={tSettings(
								"captions.applyPreset",
								"Apply preset: {{name}}",
								{
									name,
								},
							)}
							data-caption-preset={preset.id}
							className={cn(
								WALLPAPER_TILE_CLASS,
								"flex aspect-auto h-11 items-center justify-center px-2",
								selected && WALLPAPER_TILE_SELECTED_CLASS,
							)}
						>
							<span
								aria-hidden="true"
								className="absolute inset-0"
								style={{ background: PRESET_PREVIEW_SCENE }}
							/>
							<CaptionPresetPreview preset={preset} label={name} />
						</ToggleButton>
					);
				})}
			</div>
		</InspectorGroup>
	);
}

type CaptionChoiceOption<T extends string> = {
	value: T;
	key: string;
	label: string;
};

function CaptionChoiceGrid<T extends string>({
	label,
	ariaLabel,
	value,
	options,
	onChange,
}: {
	label: string;
	ariaLabel?: string;
	value: T;
	options: readonly CaptionChoiceOption<T>[];
	onChange: (value: T) => void;
}) {
	const tSettings = useScopedT("settings");
	return (
		<div className="flex flex-col gap-2">
			<Label className="text-xs font-medium">{label}</Label>
			<ChoiceGroup
				aria-label={ariaLabel ?? label}
				value={value}
				onValueChange={(next) => onChange(next as T)}
				className="grid grid-cols-2 gap-2"
			>
				{options.map((option) => (
					<ChoiceItem
						key={option.value}
						value={option.value}
						className={SEGMENT_ITEM_CLASS}
					>
						{tSettings(`captions.${option.key}`, option.label)}
					</ChoiceItem>
				))}
			</ChoiceGroup>
		</div>
	);
}

function CaptionHighlightControls({
	settings,
	update,
}: Pick<CaptionStyleGroupProps, "settings" | "update">) {
	const tSettings = useScopedT("settings");
	const highlightColorLabel = tSettings("captions.highlightColor", "Highlight color");
	const activeTextLabel = tSettings("captions.activeTextColor", "Active text");

	return (
		<>
			<CaptionChoiceGrid
				label={tSettings("captions.wordHighlight", "Word highlight")}
				value={settings.highlightMode}
				options={CAPTION_HIGHLIGHT_OPTIONS}
				onChange={(highlightMode) => update({ highlightMode })}
			/>
			{settings.highlightMode === "pill" ? (
				<>
					<FieldRow label={highlightColorLabel}>
						<ColorControl
							compact
							label={highlightColorLabel}
							value={settings.highlightColor}
							onChange={(color) => update({ highlightColor: color.slice(0, 7) })}
						/>
					</FieldRow>
					<FieldRow label={activeTextLabel}>
						<ColorControl
							compact
							label={activeTextLabel}
							value={settings.activeTextColor}
							onChange={(color) => update({ activeTextColor: color.slice(0, 7) })}
						/>
					</FieldRow>
				</>
			) : null}
			{settings.highlightMode === "color" || settings.highlightMode === "scale" ? (
				<FieldRow label={highlightColorLabel}>
					<ColorControl
						compact
						label={highlightColorLabel}
						value={settings.activeTextColor}
						onChange={(color) => update({ activeTextColor: color.slice(0, 7) })}
					/>
				</FieldRow>
			) : null}
		</>
	);
}

/** One-click style presets and caption text controls: font, weight, size, color and uppercase. */
export function CaptionTextGroup({ className, settings, update }: CaptionStyleGroupProps) {
	const tSettings = useScopedT("settings");
	const fontLabel = tSettings("captions.font", "Font");
	const weightLabel = tSettings("captions.weight", "Weight");
	const defaultFontFamily = getDefaultCaptionFontFamily();

	return (
		<>
			<CaptionPresetStrip className={className} settings={settings} update={update} />
			<InspectorGroup className={className} title={tSettings("captions.textGroup", "Text")}>
				<FieldRow label={fontLabel}>
					<FontFamilySelect
						label={fontLabel}
						value={settings.fontFamily || defaultFontFamily}
						onChange={(fontFamily) => update({ fontFamily })}
						defaultOption={{
							value: defaultFontFamily,
							label: tSettings("captions.defaultFont", "Default"),
						}}
					/>
				</FieldRow>
				<div className="flex flex-col gap-2">
					<Label className="text-xs font-medium">{weightLabel}</Label>
					<ChoiceGroup
						aria-label={weightLabel}
						value={String(settings.fontWeight)}
						onValueChange={(value) =>
							update({ fontWeight: Number(value) as CaptionFontWeight })
						}
						className="grid grid-cols-2 gap-2"
					>
						{CAPTION_WEIGHT_OPTIONS.map((option) => (
							<ChoiceItem
								key={option.value}
								value={String(option.value)}
								className={SEGMENT_ITEM_CLASS}
							>
								{tSettings(`captions.${option.key}`, option.label)}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</div>
				<SliderControl
					label={tSettings("captions.size", "Size")}
					value={settings.fontSize}
					min={16}
					max={72}
					step={1}
					onChange={(value) => update({ fontSize: value })}
					formatValue={(value) => `${Math.round(value)}px`}
				/>
				<FieldRow label={tSettings("captions.color", "Color")}>
					<ColorControl
						compact
						label={tSettings("captions.textColor", "Text color")}
						value={settings.textColor}
						onChange={(color) => update({ textColor: color })}
					/>
				</FieldRow>
				<ToggleRow
					label={tSettings("captions.uppercase", "Uppercase")}
					checked={settings.uppercase}
					onCheckedChange={(uppercase) => update({ uppercase })}
				/>
			</InspectorGroup>
		</>
	);
}

/** The caption box, position, active-word highlight and animation, with outline/shadow/layout under Fine-tune. */
export function CaptionBoxGroup({ className, settings, update }: CaptionStyleGroupProps) {
	const tSettings = useScopedT("settings");
	const boxColorLabel = tSettings("captions.boxColor", "Box color");
	const positionLabel = tSettings("captions.position", "Position");
	const outlineColorLabel = tSettings("captions.outlineColor", "Outline color");

	return (
		<InspectorGroup
			className={className}
			title={tSettings("captions.boxAndAnimation", "Box and animation")}
		>
			<FieldRow label={boxColorLabel}>
				<ColorControl
					compact
					label={boxColorLabel}
					value={settings.backgroundColor}
					onChange={(color) => update({ backgroundColor: color.slice(0, 7) })}
				/>
			</FieldRow>
			<SliderControl
				label={tSettings("captions.backdrop", "Backdrop")}
				value={settings.backgroundOpacity}
				min={0}
				max={1}
				step={0.01}
				onChange={(value) => update({ backgroundOpacity: value })}
				formatValue={(value) => `${Math.round(value * 100)}%`}
			/>
			<div className="flex flex-col gap-2">
				<Label className="text-xs font-medium">{positionLabel}</Label>
				<ChoiceGroup
					variant="segmented"
					aria-label={positionLabel}
					value={settings.verticalPosition}
					onValueChange={(value) =>
						update({ verticalPosition: value as CaptionVerticalPosition })
					}
				>
					{CAPTION_POSITION_OPTIONS.map((option) => (
						<ChoiceItem key={option.value} value={option.value}>
							{tSettings(`captions.${option.key}`, option.label)}
						</ChoiceItem>
					))}
				</ChoiceGroup>
			</div>
			<CaptionHighlightControls settings={settings} update={update} />
			<CaptionChoiceGrid
				label={tSettings("captions.animation", "Animation")}
				ariaLabel={tSettings("captions.animationLabel", "Caption animation")}
				value={settings.animationStyle}
				options={CAPTION_ANIMATION_OPTIONS}
				onChange={(animationStyle) => update({ animationStyle })}
			/>
			<FineTune
				id="captions.layout"
				label={tSettings("fineTune.captionLayout", "Fine-tune layout")}
			>
				<SliderControl
					label={tSettings("captions.outline", "Outline")}
					value={settings.strokeWidth}
					min={0}
					max={6}
					step={0.5}
					onChange={(strokeWidth) => update({ strokeWidth })}
					formatValue={(value) =>
						`${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}px`
					}
				/>
				{settings.strokeWidth > 0 ? (
					<FieldRow label={outlineColorLabel}>
						<ColorControl
							compact
							label={outlineColorLabel}
							value={settings.strokeColor}
							onChange={(color) => update({ strokeColor: color.slice(0, 7) })}
						/>
					</FieldRow>
				) : null}
				<ToggleRow
					label={tSettings("captions.textShadow", "Drop shadow")}
					checked={settings.textShadow}
					onCheckedChange={(textShadow) => update({ textShadow })}
				/>
				<SliderControl
					label={tSettings("captions.lines", "Lines")}
					value={settings.maxRows}
					min={1}
					max={4}
					step={1}
					onChange={(value) => update({ maxRows: Math.round(value) })}
					formatValue={(value) => `${Math.round(value)}`}
				/>
				<SliderControl
					label={tSettings("captions.maxWidthLabel", "Max width")}
					value={settings.maxWidth}
					min={40}
					max={95}
					step={1}
					onChange={(value) => update({ maxWidth: value })}
					formatValue={(value) => `${Math.round(value)}%`}
				/>
				<div className={switchedOffGroupClass(settings.verticalPosition === "middle")}>
					<SliderControl
						label={tSettings("captions.edgeOffset", "Edge offset")}
						value={settings.bottomOffset}
						min={0}
						max={30}
						step={1}
						onChange={(value) => update({ bottomOffset: value })}
						formatValue={(value) => `${Math.round(value)}%`}
					/>
				</div>
				<SliderControl
					label={tSettings("captions.cornerRadius", "Corner radius")}
					value={settings.boxRadius}
					min={0}
					max={40}
					step={0.5}
					onChange={(value) => update({ boxRadius: value })}
					formatValue={(value) =>
						`${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}px`
					}
				/>
			</FineTune>
		</InspectorGroup>
	);
}
