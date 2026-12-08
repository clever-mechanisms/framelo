import {
	ColorArea,
	ColorField,
	ColorPicker,
	ColorSlider,
	ColorSwatchPicker,
	Input,
	Popover,
} from "@heroui/react";
import { Button } from "@/components/ui/button";
import { FolderSimple, Plus, X } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { FOLDER_COLORS } from "./useProjectFolders";

export function FolderColors({
	value,
	onChange,
	custom,
	onCustomChange,
	name,
}: {
	value: string;
	onChange: (color: string) => void;
	custom: string[];
	onCustomChange: (colors: string[]) => void;
	name: string;
}) {
	const tCommon = useScopedT("common");
	const colors = [...new Set([...FOLDER_COLORS, ...custom])];
	const hexLabel = tCommon("dashboard.folders.hexColor", "Hex color");
	return (
		<ColorPicker value={value} onChange={(color) => onChange(color.toString("hex"))}>
			<Button
				variant="ghost"
				size="icon-xs"
				aria-label={tCommon("dashboard.folders.changeColor", "Change color for {{name}}", {
					name,
				})}
				// The folder row is a list row, so its focus rings are inset (RULES.md "Lists and
				// rows"): HeroUI's focus ring is an outline (index.css), pulled 2px inside the 28px
				// circle so it stays clear of the name and the row's edge.
				className="shrink-0 data-[focus-visible=true]:-outline-offset-2"
			>
				<FolderSimple weight="fill" className="size-4.5" style={{ color: value }} />
			</Button>
			<ColorPicker.Popover>
				<Popover.Dialog
					aria-label={tCommon("dashboard.folders.color", "Folder color")}
					className="flex w-60 flex-col gap-3 p-4"
				>
					{/* Six 24px swatches per row, spread to the picker's full width: the presets fill
					    one line, saved colors wrap below in the same columns. */}
					<ColorSwatchPicker
						aria-label={tCommon("dashboard.folders.colors", "Folder colors")}
						className="grid grid-cols-[repeat(6,1.5rem)] justify-between gap-y-1.5"
					>
						{colors.map((color) => (
							<ColorSwatchPicker.Item
								key={color}
								color={color}
								className="size-6 rounded-md"
							>
								<ColorSwatchPicker.Swatch />
								<ColorSwatchPicker.Indicator />
							</ColorSwatchPicker.Item>
						))}
					</ColorSwatchPicker>
					<ColorArea
						colorSpace="hsb"
						xChannel="saturation"
						yChannel="brightness"
						className="h-32"
					>
						<ColorArea.Thumb />
					</ColorArea>
					<ColorSlider colorSpace="hsb" channel="hue">
						<ColorSlider.Track>
							<ColorSlider.Thumb />
						</ColorSlider.Track>
					</ColorSlider>
					<div className="flex items-center gap-2">
						<ColorField aria-label={hexLabel} className="min-w-0 flex-1">
							<Input aria-label={hexLabel} className="h-8 min-h-8 tabular-nums" />
						</ColorField>
						<Button
							variant="secondary"
							size="icon-sm"
							aria-label={
								custom.includes(value)
									? tCommon(
											"dashboard.folders.removeCustomColor",
											"Remove custom color",
										)
									: tCommon(
											"dashboard.folders.saveCustomColor",
											"Save custom color",
										)
							}
							disabled={FOLDER_COLORS.includes(value)}
							className="shrink-0"
							onClick={() =>
								onCustomChange(
									custom.includes(value)
										? custom.filter((color) => color !== value)
										: [...custom, value],
								)
							}
						>
							{custom.includes(value) ? (
								<X className="size-4" />
							) : (
								<Plus className="size-4" />
							)}
						</Button>
					</div>
				</Popover.Dialog>
			</ColorPicker.Popover>
		</ColorPicker>
	);
}
