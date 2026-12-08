import { Description, ToggleButton } from "@heroui/react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import {
	applyColorGradePreset,
	COLOR_GRADE_PRESET_NONE,
	COLOR_GRADE_PRESETS,
	COLOR_GRADE_RANGES,
	type ColorGrade,
	type ColorGradePreset,
	type ColorGradeValueKey,
	DEFAULT_COLOR_GRADE,
	getColorGradePreset,
	isColorGradeActive,
	setColorGradeValue,
} from "@/lib/scene/frame/colorGrade";
import { cn } from "@/lib/utils";
import { FineTune } from "../controls/FineTune";
import { HINT_CLASS, InspectorGroup, ResetButton } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { WALLPAPER_TILE_CLASS, WALLPAPER_TILE_SELECTED_CLASS } from "../controls/WallpaperGrid";

export type ColorGradeSectionProps = {
	colorGrade?: ColorGrade;
	onColorGradeChange?: (grade: ColorGrade) => void;
};

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/colorCorrection.ts
const PREVIEW_SCENE = "linear-gradient(160deg, #60a5fa 0%, #e2e8f0 35%, #fb923c 62%, #1e293b 100%)";
const PREVIEW_GRAIN = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/></filter><rect width='64' height='64' filter='url(%23n)'/></svg>")`;

/** Fine-tune sliders, in the order of the shader's steps. Values show as percentages. */
const FINE_TUNE_SLIDERS: { key: ColorGradeValueKey; fallback: string }[] = [
	{ key: "exposure", fallback: "Exposure" },
	{ key: "contrast", fallback: "Contrast" },
	{ key: "saturation", fallback: "Saturation" },
	{ key: "temperature", fallback: "Temperature" },
	{ key: "tint", fallback: "Tint" },
	{ key: "fade", fallback: "Fade" },
	{ key: "splitTone", fallback: "Split tone" },
	{ key: "vignette", fallback: "Vignette" },
];

function formatPercent(value: number) {
	return `${Math.round(value * 100)}%`;
}

/** A CSS approximation of a preset on a fixed sample scene. */
function ColorGradeThumbnail({ preset }: { preset: ColorGradePreset }) {
	return (
		<span aria-hidden="true" className="absolute inset-0">
			<span
				className="absolute inset-0"
				style={{ background: PREVIEW_SCENE, filter: preset.preview.filter }}
			/>
			{preset.preview.overlay ? (
				<span
					className="absolute inset-0"
					style={{ background: preset.preview.overlay, mixBlendMode: "overlay" }}
				/>
			) : null}
			{preset.values.vignette > 0 ? (
				<span
					className="absolute inset-0"
					style={{
						background: `radial-gradient(ellipse at center, transparent 40%, rgba(0, 0, 0, ${(
							preset.values.vignette * 0.75
						).toFixed(3)}) 100%)`,
					}}
				/>
			) : null}
			{preset.values.grain > 0 ? (
				<span
					className="absolute inset-0"
					style={{
						backgroundImage: PREVIEW_GRAIN,
						opacity: Math.min(1, preset.values.grain * 1.2),
						mixBlendMode: "overlay",
					}}
				/>
			) : null}
		</span>
	);
}

/** Look tab "Color" group: grade presets, strength, grain and per-value fine-tuning. */
export function ColorGradeSection({
	colorGrade = DEFAULT_COLOR_GRADE,
	onColorGradeChange,
}: ColorGradeSectionProps) {
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const preset = getColorGradePreset(colorGrade.preset);
	const presetLabel = (item: ColorGradePreset) =>
		tSettings(`color.presets.${item.id}.label`, item.label);
	const presetDescription = (item: ColorGradePreset) =>
		tSettings(`color.presets.${item.id}.description`, item.description);
	const isDefault =
		colorGrade.preset === COLOR_GRADE_PRESET_NONE && !isColorGradeActive(colorGrade);
	const setValue = (key: ColorGradeValueKey, value: number) =>
		onColorGradeChange?.(setColorGradeValue(colorGrade, key, value));

	return (
		<InspectorGroup
			title={tSettings("color.title", "Color")}
			action={
				isDefault ? null : (
					<ResetButton
						label={t("common.actions.reset", "Reset")}
						ariaLabel={tSettings("color.reset", "Reset color")}
						onClick={() => onColorGradeChange?.({ ...DEFAULT_COLOR_GRADE })}
					/>
				)
			}
		>
			<fieldset
				className="grid min-w-auto grid-cols-3 gap-2"
				aria-label={tSettings("color.presetsLabel", "Color presets")}
				data-color-grade-presets
			>
				{COLOR_GRADE_PRESETS.map((item) => {
					const selected = colorGrade.preset === item.id;
					const label = presetLabel(item);
					return (
						// 6px to the caption: the picked tile's outline sits 4px out and keeps clear of it.
						<div key={item.id} className="flex min-w-0 flex-col items-center gap-1.5">
							<ToggleButton
								isSelected={selected}
								aria-label={label}
								onChange={() =>
									onColorGradeChange?.(applyColorGradePreset(item.id))
								}
								// The wallpaper tile recipe: 8px corners, accent outline when picked, inset focus ring.
								className={cn(
									WALLPAPER_TILE_CLASS,
									"aspect-video",
									selected && WALLPAPER_TILE_SELECTED_CLASS,
								)}
							>
								<ColorGradeThumbnail preset={item} />
							</ToggleButton>
							<span
								className={cn(
									"max-w-full truncate text-xs transition-colors duration-150",
									selected ? "font-medium text-foreground" : "text-muted",
								)}
								title={label}
							>
								{label}
							</span>
						</div>
					);
				})}
			</fieldset>
			<Description className={HINT_CLASS} data-color-grade-description>
				{preset
					? presetDescription(preset)
					: tSettings(
							"color.customDescription",
							"Your own grade. Change it under Fine-tune colors.",
						)}
			</Description>

			<SliderControl
				label={tSettings("color.strength", "Strength")}
				value={colorGrade.intensity}
				min={0}
				max={1}
				step={0.01}
				onChange={(value) => setValue("intensity", value)}
				formatValue={formatPercent}
			/>
			<SliderControl
				label={tSettings("color.grain", "Grain")}
				value={colorGrade.grain}
				min={0}
				max={1}
				step={0.01}
				onChange={(value) => setValue("grain", value)}
				formatValue={formatPercent}
			/>
			<FineTune id="look.color" label={tSettings("color.fineTune", "Fine-tune colors")}>
				{FINE_TUNE_SLIDERS.map(({ key, fallback }) => (
					<SliderControl
						key={key}
						label={tSettings(`color.${key}`, fallback)}
						value={colorGrade[key]}
						min={COLOR_GRADE_RANGES[key].min}
						max={COLOR_GRADE_RANGES[key].max}
						step={0.01}
						onChange={(value) => setValue(key, value)}
						formatValue={formatPercent}
					/>
				))}
			</FineTune>
		</InspectorGroup>
	);
}
