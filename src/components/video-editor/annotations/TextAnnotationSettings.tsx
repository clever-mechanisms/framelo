import { Label } from "@heroui/react";
import { useId } from "react";
import { ColorControl } from "@/components/ui/color-picker";
import { TextArea } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type AnnotationRegion,
	getDefaultAnnotationFontFamily,
} from "@/lib/scene/model/annotations";
import type { AnnotationTextFx } from "@/lib/scene/textFx/textFx";
import { cn } from "@/lib/utils";
import { useScopedT } from "../../../contexts/I18nContext";
import { FontFamilySelect } from "../controls/FontFamilySelect";
import { FIELD_32_CLASS, FieldRow, InspectorGroup } from "../controls/primitives";
import { TextFxControls, TextPresetPicker } from "../textFx/TextFxControls";
import { ANNOTATION_COLOR_PALETTE } from "./annotationPalette";
import { TextFormatToggles } from "./TextFormatToggles";

const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 80, 96, 128];

/** Title presets use sizes outside the list; keep the current one selectable. */
function withCurrentSize(current: number) {
	return FONT_SIZES.includes(current)
		? FONT_SIZES
		: [...FONT_SIZES, current].sort((a, b) => a - b);
}

interface TextAnnotationSettingsProps {
	annotation: AnnotationRegion;
	onContentChange: (content: string) => void;
	onStyleChange: (style: Partial<AnnotationRegion["style"]>) => void;
	onTextFxChange?: (patch: Partial<AnnotationTextFx>) => void;
	onApplyTextPreset?: (presetId: string) => void;
}

/** Content, preset, font and colours of a text annotation, then its text effects. */
export function TextAnnotationSettings({
	annotation,
	onContentChange,
	onStyleChange,
	onTextFxChange,
	onApplyTextPreset,
}: TextAnnotationSettingsProps) {
	const t = useScopedT("editor");
	const textContentId = useId();
	return (
		<>
			<InspectorGroup>
				{/* Multi-line text is the one field with its label stacked above it. */}
				<div className="flex flex-col gap-2">
					<Label htmlFor={textContentId} className="text-xs font-medium">
						{t("annotations.textContent")}
					</Label>
					<TextArea
						id={textContentId}
						variant="secondary"
						value={annotation.textContent || annotation.content}
						onChange={(e) => onContentChange(e.target.value)}
						placeholder={t("annotations.textPlaceholder")}
						rows={3}
						className="w-full resize-none px-3 py-2"
					/>
				</div>
			</InspectorGroup>

			{onApplyTextPreset ? (
				<TextPresetPicker annotation={annotation} onApplyPreset={onApplyTextPreset} />
			) : null}

			<InspectorGroup>
				<FieldRow label={t("annotations.fontStyle")}>
					<FontFamilySelect
						label={t("annotations.fontStyle")}
						value={annotation.style.fontFamily}
						onChange={(fontFamily) => onStyleChange({ fontFamily })}
						defaultOption={{
							value: getDefaultAnnotationFontFamily(),
							label: t("annotations.defaultFont", "Default"),
						}}
					/>
				</FieldRow>
				<FieldRow label={t("annotations.size")}>
					<Select
						aria-label={t("annotations.size")}
						value={annotation.style.fontSize.toString()}
						onValueChange={(value) =>
							onStyleChange({ fontSize: Number.parseInt(value) })
						}
						className="w-full"
					>
						<SelectTrigger className={cn("w-full tabular-nums", FIELD_32_CLASS)}>
							<SelectValue placeholder={t("annotations.size")} />
						</SelectTrigger>
						<SelectContent className="max-h-[200px]">
							{withCurrentSize(annotation.style.fontSize).map((size) => (
								<SelectItem
									key={size}
									value={size.toString()}
									textValue={`${size}px`}
								>
									{size}px
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</FieldRow>

				<TextFormatToggles
					annotation={annotation}
					onStyleChange={onStyleChange}
					onTextFxChange={onTextFxChange}
				/>

				<FieldRow label={t("annotations.textColor")}>
					<ColorControl
						value={annotation.style.color}
						label={t("annotations.textColor")}
						onChange={(color) => onStyleChange({ color })}
						colors={ANNOTATION_COLOR_PALETTE}
						compact
					/>
				</FieldRow>
				<FieldRow label={t("annotations.background")}>
					<ColorControl
						value={annotation.style.backgroundColor}
						label={t("annotations.background")}
						onChange={(color) => onStyleChange({ backgroundColor: color })}
						colors={ANNOTATION_COLOR_PALETTE}
						compact
						onClear={() => onStyleChange({ backgroundColor: "transparent" })}
					/>
				</FieldRow>
			</InspectorGroup>

			{onTextFxChange ? (
				<TextFxControls annotation={annotation} onTextFxChange={onTextFxChange} />
			) : null}
		</>
	);
}
