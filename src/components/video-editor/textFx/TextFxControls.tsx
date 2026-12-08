import { ToggleButton } from "@heroui/react";
import type { CSSProperties } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { ColorControl } from "@/components/ui/color-picker";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { TEXT_ANIMATIONS, type TextAnimation } from "@/lib/scene/textFx/textAnimation";
import {
	type AnnotationTextFx,
	DEFAULT_TEXT_FX,
	isNeutralTextFx,
	resolveTextFontWeight,
	resolveTextFx,
	TEXT_BACKGROUND_SHAPES,
	TEXT_PRESETS,
	type TextBackgroundShape,
	type TextPreset,
} from "@/lib/scene/textFx/textFx";
import { matchTextPreset } from "@/lib/scene/textFx/textPresetMatch";
import { cn } from "@/lib/utils";
import { useI18n, useScopedT } from "../../../contexts/I18nContext";
import { FineTune } from "../controls/FineTune";
import {
	FIELD_32_CLASS,
	FieldRow,
	InspectorGroup,
	ResetButton,
	switchedOffGroupClass,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { WALLPAPER_TILE_CLASS, WALLPAPER_TILE_SELECTED_CLASS } from "../controls/WallpaperGrid";

/** Content behind a preset tile's name: a dim, neutral video frame in both themes. */
const PRESET_PREVIEW_SCENE = "linear-gradient(160deg, #3b4252 0%, #1f232b 100%)";

const seconds = (value: number) => `${value.toFixed(2)} s`;
const percent = (value: number) => `${Math.round(value * 100)}%`;

/** A glowing preset's tile glows in its colour; a shadowed one gets a small drop shadow. */
function presetTileTextShadow(style: TextPreset["style"]): string | undefined {
	if (style.glow > 0) return `0 0 6px ${style.color ?? "currentColor"}`;
	if (style.shadow > 0) return "0 1px 1px rgba(0,0,0,0.6)";
	return undefined;
}

/** A tile previews the preset in its own font, weight, case and colours. */
function presetTileStyle(preset: TextPreset): CSSProperties {
	const style = preset.style;
	const hasBackground = style.backgroundColor !== null;
	return {
		fontFamily: style.fontFamily,
		fontWeight: style.fontWeight,
		fontStyle: style.italic ? "italic" : "normal",
		textTransform: style.uppercase ? "uppercase" : "none",
		letterSpacing: style.letterSpacing > 2 ? "0.12em" : undefined,
		color: style.color ?? undefined,
		backgroundImage: style.gradientColor
			? `linear-gradient(90deg, ${style.color ?? "currentColor"}, ${style.gradientColor})`
			: undefined,
		WebkitBackgroundClip: style.gradientColor ? "text" : undefined,
		WebkitTextFillColor: style.gradientColor ? "transparent" : undefined,
		backgroundColor: hasBackground ? (style.backgroundColor ?? undefined) : undefined,
		borderRadius: style.backgroundShape === "pill" ? 999 : 4,
		padding: hasBackground ? "1px 6px" : undefined,
		textShadow: presetTileTextShadow(style),
		WebkitTextStroke: style.strokeWidth > 0 ? `0.5px ${style.strokeColor}` : undefined,
	};
}

/** Cap's title presets as a grid of styled tiles; the matching one shows selected. */
export function TextPresetPicker({
	annotation,
	onApplyPreset,
}: {
	annotation: AnnotationRegion;
	onApplyPreset: (presetId: string) => void;
}) {
	const t = useScopedT("editor");
	const selected = matchTextPreset(annotation);
	return (
		<InspectorGroup title={t("annotations.textFx.presets", "Title presets")}>
			<div className="grid grid-cols-2 gap-2" data-text-presets>
				{TEXT_PRESETS.map((preset) => {
					const name = t(`annotations.textFx.presetNames.${preset.id}`, preset.id);
					return (
						<ToggleButton
							key={preset.id}
							isSelected={selected === preset.id}
							onPress={() => onApplyPreset(preset.id)}
							aria-label={t(
								"annotations.textFx.applyPreset",
								"Apply preset: {{name}}",
								{
									name,
								},
							)}
							data-text-preset={preset.id}
							// The wallpaper tile recipe (8px corners, accent outline when picked, inset
							// focus ring): each name previews the preset's own type over a dark sample
							// frame, so white and glowing titles read in the light theme too.
							className={cn(
								WALLPAPER_TILE_CLASS,
								"flex aspect-auto h-11 items-center justify-center px-2",
								selected === preset.id && WALLPAPER_TILE_SELECTED_CLASS,
							)}
						>
							<span
								aria-hidden="true"
								className="absolute inset-0"
								style={{ background: PRESET_PREVIEW_SCENE }}
							/>
							<span
								className="relative max-w-full truncate text-sm leading-tight text-white"
								style={presetTileStyle(preset)}
							>
								{name}
							</span>
						</ToggleButton>
					);
				})}
			</div>
		</InspectorGroup>
	);
}

function AnimationRow({
	label,
	value,
	duration,
	onChange,
	onDurationChange,
	durationLabel,
}: {
	label: string;
	value: TextAnimation;
	duration: number;
	onChange: (value: TextAnimation) => void;
	onDurationChange: (value: number) => void;
	durationLabel: string;
}) {
	const t = useScopedT("editor");
	return (
		<>
			<FieldRow label={label}>
				<Select
					aria-label={label}
					value={value}
					onValueChange={(next) => onChange(next as TextAnimation)}
					className="w-full"
				>
					<SelectTrigger className={cn("w-full", FIELD_32_CLASS)}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent className="max-h-[260px]">
						{TEXT_ANIMATIONS.map((animation) => {
							const name = t(`annotations.textFx.animations.${animation}`, animation);
							return (
								<SelectItem key={animation} value={animation} textValue={name}>
									{name}
								</SelectItem>
							);
						})}
					</SelectContent>
				</Select>
			</FieldRow>
			{value === "none" ? null : (
				<SliderControl
					label={durationLabel}
					value={duration}
					min={0.05}
					max={2}
					step={0.05}
					onChange={onDurationChange}
					formatValue={seconds}
				/>
			)}
		</>
	);
}

/** Enter/exit animation and the look effects the presets use, for one text annotation. */
export function TextFxControls({
	annotation,
	onTextFxChange,
}: {
	annotation: AnnotationRegion;
	onTextFxChange: (patch: Partial<AnnotationTextFx>) => void;
}) {
	const t = useScopedT("editor");
	const { t: tAll } = useI18n();
	const fx = resolveTextFx(annotation);
	const plainWeight = annotation.style.fontWeight === "bold" ? 700 : 400;
	const hasBackground =
		Boolean(annotation.style.backgroundColor) &&
		annotation.style.backgroundColor !== "transparent";

	return (
		<InspectorGroup
			title={t("annotations.textFx.animation", "Animation")}
			action={
				isNeutralTextFx(fx) ? null : (
					<ResetButton
						label={tAll("common.actions.reset", "Reset")}
						ariaLabel={t("annotations.textFx.reset", "Reset effects")}
						onClick={() => onTextFxChange({ ...DEFAULT_TEXT_FX })}
					/>
				)
			}
		>
			<AnimationRow
				label={t("annotations.textFx.animationIn", "In")}
				value={fx.animationIn}
				duration={fx.animationInDuration}
				onChange={(animationIn) => onTextFxChange({ animationIn })}
				onDurationChange={(animationInDuration) => onTextFxChange({ animationInDuration })}
				durationLabel={t("annotations.textFx.inDuration", "In duration")}
			/>
			<AnimationRow
				label={t("annotations.textFx.animationOut", "Out")}
				value={fx.animationOut}
				duration={fx.animationOutDuration}
				onChange={(animationOut) => onTextFxChange({ animationOut })}
				onDurationChange={(animationOutDuration) =>
					onTextFxChange({ animationOutDuration })
				}
				durationLabel={t("annotations.textFx.outDuration", "Out duration")}
			/>

			<FineTune
				id="annotation.textEffects"
				label={t("annotations.textFx.effects", "Text effects")}
			>
				<ToggleRow
					label={t("annotations.textFx.uppercase", "Uppercase")}
					checked={fx.uppercase}
					onCheckedChange={(uppercase) => onTextFxChange({ uppercase })}
				/>
				<SliderControl
					label={t("annotations.textFx.weight", "Weight")}
					value={resolveTextFontWeight(annotation.style, fx)}
					min={100}
					max={900}
					step={100}
					onChange={(weight) =>
						onTextFxChange({ fontWeight: weight === plainWeight ? null : weight })
					}
					formatValue={String}
				/>
				<SliderControl
					label={t("annotations.textFx.letterSpacing", "Letter spacing")}
					value={fx.letterSpacing}
					min={-10}
					max={40}
					step={0.5}
					onChange={(letterSpacing) => onTextFxChange({ letterSpacing })}
					formatValue={(value) => `${value}px`}
				/>
				<SliderControl
					label={t("annotations.textFx.lineHeight", "Line height")}
					value={fx.lineHeight}
					min={0.8}
					max={2.5}
					step={0.05}
					onChange={(lineHeight) => onTextFxChange({ lineHeight })}
					formatValue={(value) => value.toFixed(2)}
				/>
				<SliderControl
					label={t("annotations.textFx.shadow", "Shadow")}
					value={fx.shadow}
					min={0}
					max={1}
					step={0.05}
					onChange={(shadow) => onTextFxChange({ shadow })}
					formatValue={percent}
				/>
				<SliderControl
					label={t("annotations.textFx.glow", "Glow")}
					value={fx.glow}
					min={0}
					max={1}
					step={0.05}
					onChange={(glow) => onTextFxChange({ glow })}
					formatValue={percent}
				/>
				<SliderControl
					label={t("annotations.textFx.outline", "Outline")}
					value={fx.strokeWidth}
					min={0}
					max={20}
					step={1}
					onChange={(strokeWidth) => onTextFxChange({ strokeWidth })}
					formatValue={(value) => `${value}px`}
				/>
				{fx.strokeWidth > 0 ? (
					<FieldRow label={t("annotations.textFx.outlineColor", "Outline color")}>
						<ColorControl
							value={fx.strokeColor}
							label={t("annotations.textFx.outlineColor", "Outline color")}
							onChange={(strokeColor) => onTextFxChange({ strokeColor })}
							compact
						/>
					</FieldRow>
				) : null}
				<FieldRow label={t("annotations.textFx.gradient", "Gradient")}>
					<ColorControl
						value={fx.gradientColor ?? "transparent"}
						label={t("annotations.textFx.gradient", "Gradient")}
						onChange={(gradientColor) => onTextFxChange({ gradientColor })}
						onClear={() => onTextFxChange({ gradientColor: null })}
						compact
					/>
				</FieldRow>
				{/* Only drawn with a background color; dimmed like a switched-off group until then. */}
				<FieldRow
					label={t("annotations.textFx.backgroundShape", "Background shape")}
					className={switchedOffGroupClass(!hasBackground)}
				>
					<div className="w-full">
						<ChoiceGroup
							variant="segmented"
							aria-label={t("annotations.textFx.backgroundShape", "Background shape")}
							value={fx.backgroundShape}
							onValueChange={(value) =>
								onTextFxChange({ backgroundShape: value as TextBackgroundShape })
							}
						>
							{TEXT_BACKGROUND_SHAPES.map((shape) => (
								<ChoiceItem key={shape} value={shape}>
									{t(`annotations.textFx.shapes.${shape}`, shape)}
								</ChoiceItem>
							))}
						</ChoiceGroup>
					</div>
				</FieldRow>
			</FineTune>
		</InspectorGroup>
	);
}
