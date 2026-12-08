import type { AnnotationRegion, AnnotationType, FigureData } from "@/lib/scene/model/annotations";
import type { AnnotationTextFx } from "@/lib/scene/textFx/textFx";
import { cn } from "@/lib/utils";
import { useScopedT } from "../../../contexts/I18nContext";
import { FineTune } from "../controls/FineTune";
import { DeleteItemButton, HINT_CLASS, InspectorStack } from "../controls/primitives";
import { AnnotationTypePicker } from "./AnnotationTypePicker";
import { ArrowAnnotationSettings } from "./ArrowAnnotationSettings";
import { BlurAnnotationSettings } from "./BlurAnnotationSettings";
import { ImageAnnotationSettings } from "./ImageAnnotationSettings";
import { TextAnnotationSettings } from "./TextAnnotationSettings";

interface AnnotationSettingsPanelProps {
	annotation: AnnotationRegion;
	onContentChange: (content: string) => void;
	onTypeChange: (type: AnnotationType) => void;
	onStyleChange: (style: Partial<AnnotationRegion["style"]>) => void;
	onFigureDataChange?: (figureData: FigureData) => void;
	onBlurIntensityChange?: (intensity: number) => void;
	onBlurColorChange?: (color: string) => void;
	onTextFxChange?: (patch: Partial<AnnotationTextFx>) => void;
	onApplyTextPreset?: (presetId: string) => void;
	/** Effect, settings and keyframes of a blur annotation (see annotationMask.ts). */
	onMaskEdit?: (edit: (annotation: AnnotationRegion) => AnnotationRegion) => void;
}

/** Delete labels name the item the way the breadcrumb does ("Text 1" -> "Delete text"). */
const DELETE_LABEL_KEYS: Record<AnnotationType, string> = {
	text: "annotations.deleteText",
	image: "annotations.deleteImage",
	figure: "annotations.deleteArrow",
	blur: "annotations.deleteBlur",
};

/** The selected annotation's footer button, named after its type ("Delete text"). */
export function AnnotationDeleteButton({
	type,
	onDelete,
}: {
	type: AnnotationType;
	onDelete: () => void;
}) {
	const t = useScopedT("editor");
	return <DeleteItemButton label={t(DELETE_LABEL_KEYS[type])} onClick={onDelete} />;
}

export function AnnotationSettingsPanel({
	annotation,
	onContentChange,
	onTypeChange,
	onStyleChange,
	onFigureDataChange,
	onBlurIntensityChange,
	onBlurColorChange,
	onTextFxChange,
	onApplyTextPreset,
	onMaskEdit,
}: AnnotationSettingsPanelProps) {
	const t = useScopedT("editor");
	return (
		<InspectorStack>
			<AnnotationTypePicker type={annotation.type} onTypeChange={onTypeChange} />

			{annotation.type === "text" && (
				<TextAnnotationSettings
					annotation={annotation}
					onContentChange={onContentChange}
					onStyleChange={onStyleChange}
					onTextFxChange={onTextFxChange}
					onApplyTextPreset={onApplyTextPreset}
				/>
			)}

			{annotation.type === "image" && (
				<ImageAnnotationSettings
					annotation={annotation}
					onContentChange={onContentChange}
				/>
			)}

			{annotation.type === "figure" && (
				<ArrowAnnotationSettings
					annotation={annotation}
					onFigureDataChange={onFigureDataChange}
				/>
			)}

			{annotation.type === "blur" && (
				<BlurAnnotationSettings
					annotation={annotation}
					onBlurIntensityChange={onBlurIntensityChange}
					onBlurColorChange={onBlurColorChange}
					onMaskEdit={onMaskEdit}
				/>
			)}

			<FineTune id="annotation.tips" label={t("annotations.shortcutsAndTips")}>
				<ul className={cn(HINT_CLASS, "flex list-disc flex-col gap-1.5 ps-4")}>
					<li>{t("annotations.tipSelectAnnotation")}</li>
					<li>{t("annotations.tipCycleForward")}</li>
					<li>{t("annotations.tipCycleBackward")}</li>
				</ul>
			</FineTune>
		</InspectorStack>
	);
}
