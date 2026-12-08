import { Label } from "@heroui/react";
import { Button } from "@/components/ui/button";
import { ColorControl, ColorPalette } from "@/components/ui/color-picker";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { useScopedT } from "../../../contexts/I18nContext";
import { InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { AnnotationMaskSection } from "./AnnotationMaskSection";
import { ANNOTATION_COLOR_PALETTE } from "./annotationPalette";

interface BlurAnnotationSettingsProps {
	annotation: AnnotationRegion;
	onBlurIntensityChange?: (intensity: number) => void;
	onBlurColorChange?: (color: string) => void;
	/** Effect, settings and keyframes of a blur annotation (see annotationMask.ts). */
	onMaskEdit?: (edit: (annotation: AnnotationRegion) => AnnotationRegion) => void;
}

/** The mask effect of a blur annotation, then the classic blur's amount and cover colour. */
export function BlurAnnotationSettings({
	annotation,
	onBlurIntensityChange,
	onBlurColorChange,
	onMaskEdit,
}: BlurAnnotationSettingsProps) {
	const t = useScopedT("editor");
	return (
		<>
			{onMaskEdit && (
				<AnnotationMaskSection annotation={annotation} onMaskEdit={onMaskEdit} />
			)}

			{!annotation.mask && (
				<InspectorGroup>
					<SliderControl
						label={t("annotations.blurAmount", "Blur amount")}
						value={annotation.blurIntensity ?? 20}
						min={1}
						max={100}
						step={1}
						onChange={(value) => onBlurIntensityChange?.(value)}
						formatValue={(value) => `${Math.round(value)}`}
					/>
					<div className="flex flex-col gap-3">
						<Label className="text-xs font-medium">
							{t("annotations.solidColor", "Cover with a solid color")}
						</Label>
						<Button
							variant="secondary"
							size="sm"
							className="self-start"
							aria-pressed={
								!annotation.blurColor || annotation.blurColor === "transparent"
							}
							onClick={() => onBlurColorChange?.("")}
						>
							{t("annotations.none", "None")}
						</Button>
						<ColorPalette
							// Sixteen colors in two even rows of eight.
							className="grid grid-cols-8 justify-items-center gap-x-0 gap-y-2 [&>*]:size-7"
							color={annotation.blurColor || "transparent"}
							colors={ANNOTATION_COLOR_PALETTE}
							onChange={({ hex }) => onBlurColorChange?.(hex)}
						/>
						<ColorControl
							label={t("annotations.customColor", "Custom color")}
							value={annotation.blurColor || "#000000"}
							onChange={(color) => onBlurColorChange?.(color)}
						/>
					</div>
				</InspectorGroup>
			)}
		</>
	);
}
