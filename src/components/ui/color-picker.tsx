import {
	ColorArea,
	ColorField,
	ColorPicker,
	ColorSlider,
	ColorSwatch,
	ColorSwatchPicker,
	Input,
	Label,
	Popover,
} from "@heroui/react";
import { useScopedT } from "@/contexts/I18nContext";
import { Button } from "./button";

/**
 * HeroUI marks the picked swatch with a ring in the swatch's own color, which vanishes for white
 * on a light panel (and black on a dark one). Draw it in accent instead, the selected-value color
 * the wallpaper tiles use, so every palette reads the same in both themes.
 */
const SWATCH_ITEM_CLASS = "data-[selected=true]:border-accent";
/** A resting hairline so white and black swatches keep their edge on a same-colored panel. */
const SWATCH_CLASS = "ring-1 ring-inset ring-foreground/10";
/**
 * HeroUI's black check for light swatches never applies (its nested selector is broken), so the
 * white check disappears on a white swatch. Apply it from the indicator's own `data-light-color`.
 */
const SWATCH_INDICATOR_CLASS = "data-[light-color=true]:*:text-black";

type PaletteProps = {
	color?: string;
	colors: readonly string[];
	onChange: (color: { hex: string }) => void;
	/** Classes for the swatch list, e.g. to lay a short palette out in one even row. */
	className?: string;
};
export function ColorPalette({ color = "#000000", colors, onChange, className }: PaletteProps) {
	return (
		<div className="flex flex-col gap-3">
			<ColorSwatchPicker
				aria-label="Colors"
				className={className}
				value={color}
				onChange={(value) => onChange({ hex: value.toString("hex") })}
			>
				{colors.map((color) => (
					<ColorSwatchPicker.Item key={color} color={color} className={SWATCH_ITEM_CLASS}>
						<ColorSwatchPicker.Swatch className={SWATCH_CLASS} />
						<ColorSwatchPicker.Indicator className={SWATCH_INDICATOR_CLASS} />
					</ColorSwatchPicker.Item>
				))}
			</ColorSwatchPicker>
		</div>
	);
}
export function ColorControl({
	value,
	onChange,
	label,
	colors,
	compact = false,
	onClear,
}: {
	value: string;
	onChange: (value: string) => void;
	label: string;
	colors?: readonly string[];
	compact?: boolean;
	onClear?: () => void;
}) {
	const t = useScopedT("editor");
	let buttonText = label;
	if (compact) {
		buttonText = value === "transparent" ? t("annotations.none") : value.toUpperCase();
	}
	return (
		<ColorPicker
			value={value === "transparent" ? "#00000000" : value}
			onChange={(color) => onChange(color.toString("hex"))}
			className={compact ? "w-full" : undefined}
		>
			<Button
				variant="secondary"
				aria-label={label}
				size="sm"
				// Compact, it is a field in a FieldRow (RULES.md "Fields"): full column width, 12px corners.
				className={
					compact
						? "w-full min-w-0 justify-start gap-2 rounded-xl px-2.5"
						: "min-w-0 max-w-full gap-2 px-3"
				}
			>
				<ColorSwatch size="sm" />
				<span className={compact ? "truncate tabular-nums" : "truncate"}>{buttonText}</span>
			</Button>
			<ColorPicker.Popover>
				<Popover.Dialog aria-label={label} className="flex w-64 flex-col gap-4 p-4">
					<ColorArea colorSpace="hsb" xChannel="saturation" yChannel="brightness">
						<ColorArea.Thumb />
					</ColorArea>
					<ColorSlider colorSpace="hsb" channel="hue">
						<ColorSlider.Track>
							<ColorSlider.Thumb />
						</ColorSlider.Track>
					</ColorSlider>
					{colors && (
						<ColorSwatchPicker aria-label="Preset colors">
							{colors.map((color) => (
								<ColorSwatchPicker.Item
									key={color}
									color={color}
									className={SWATCH_ITEM_CLASS}
								>
									<ColorSwatchPicker.Swatch className={SWATCH_CLASS} />
									<ColorSwatchPicker.Indicator
										className={SWATCH_INDICATOR_CLASS}
									/>
								</ColorSwatchPicker.Item>
							))}
						</ColorSwatchPicker>
					)}
					<ColorField>
						<Label>Hex color</Label>
						<Input />
					</ColorField>
					{onClear && (
						<Button variant="ghost" onClick={onClear}>
							Clear background
						</Button>
					)}
				</Popover.Dialog>
			</ColorPicker.Popover>
		</ColorPicker>
	);
}
