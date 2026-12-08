import { Label, ToggleButton } from "@heroui/react";
import { ColorControl } from "@/components/ui/color-picker";
import {
	type AnnotationRegion,
	type ArrowDirection,
	DEFAULT_FIGURE_DATA,
	type FigureData,
} from "@/lib/scene/model/annotations";
import { cn } from "@/lib/utils";
import { useScopedT } from "../../../contexts/I18nContext";
import { FieldRow, InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { getArrowComponent } from "./ArrowSvgs";
import { ANNOTATION_COLOR_PALETTE } from "./annotationPalette";

const DEFAULT_FIGURE_COLOR = DEFAULT_FIGURE_DATA.color;

const ARROW_DIRECTIONS: ArrowDirection[] = [
	"up",
	"down",
	"left",
	"right",
	"up-right",
	"up-left",
	"down-right",
	"down-left",
];

/** Direction, thickness and colour of an arrow ("figure") annotation. */
export function ArrowAnnotationSettings({
	annotation,
	onFigureDataChange,
}: {
	annotation: AnnotationRegion;
	onFigureDataChange?: (figureData: FigureData) => void;
}) {
	const t = useScopedT("editor");
	return (
		<InspectorGroup>
			<div className="flex flex-col gap-2">
				<Label className="text-xs font-medium">{t("annotations.arrowDirection")}</Label>
				<div className="grid grid-cols-4 gap-2">
					{ARROW_DIRECTIONS.map((direction) => {
						const ArrowComponent = getArrowComponent(direction);
						const selected = annotation.figureData?.arrowDirection === direction;
						return (
							<ToggleButton
								isSelected={selected}
								key={direction}
								onClick={() => {
									const newFigureData: FigureData = {
										...annotation.figureData!,
										arrowDirection: direction,
									};
									onFigureDataChange?.(newFigureData);
								}}
								aria-label={t(
									"annotations.arrowDirectionOption",
									"Arrow direction: {{direction}}",
									{ direction: direction.replaceAll("-", " ") },
								)}
								className={cn(
									"flex h-12 w-full min-w-0 items-center justify-center rounded-xl p-3",
									!selected && "text-muted",
								)}
							>
								<ArrowComponent color="currentColor" strokeWidth={3} />
							</ToggleButton>
						);
					})}
				</div>
			</div>
			<SliderControl
				label={t("annotations.thickness", "Thickness")}
				value={annotation.figureData?.strokeWidth || 4}
				min={1}
				max={6}
				step={1}
				onChange={(value) => {
					const newFigureData: FigureData = {
						...annotation.figureData!,
						strokeWidth: value,
					};
					onFigureDataChange?.(newFigureData);
				}}
				formatValue={(value) => `${Math.round(value)}px`}
			/>
			<FieldRow label={t("annotations.arrowColor")}>
				<ColorControl
					value={annotation.figureData?.color || DEFAULT_FIGURE_COLOR}
					label={t("annotations.arrowColor")}
					onChange={(color) =>
						onFigureDataChange?.({
							...annotation.figureData!,
							color,
						})
					}
					colors={ANNOTATION_COLOR_PALETTE}
					compact
				/>
			</FieldRow>
		</InspectorGroup>
	);
}
