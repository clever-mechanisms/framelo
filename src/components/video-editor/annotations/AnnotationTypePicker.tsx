import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import {
	ArrowRight,
	ImageSquare as ImageIcon,
	BoundingBox as SquareDashed,
	TextT as Type,
} from "@/components/ui/icons";
import type { AnnotationType } from "@/lib/scene/model/annotations";
import { useScopedT } from "../../../contexts/I18nContext";
import { InspectorGroup } from "../controls/primitives";

// Two per row, so long names ("Weichzeichnen", "Изображение") fit next to their icon.
const ANNOTATION_TYPE_ITEM_CLASS = "min-w-0 gap-1.5 px-2 text-xs";

export function AnnotationTypePicker({
	type,
	onTypeChange,
}: {
	type: AnnotationType;
	onTypeChange: (type: AnnotationType) => void;
}) {
	const t = useScopedT("editor");
	return (
		<InspectorGroup>
			<ChoiceGroup
				aria-label="Annotation type"
				value={type}
				onValueChange={(value) => onTypeChange(value as AnnotationType)}
				className="grid grid-cols-2 gap-2"
			>
				<ChoiceItem
					value="text"
					aria-label={t("annotations.text")}
					className={ANNOTATION_TYPE_ITEM_CLASS}
				>
					<Type className="size-4 shrink-0" />
					<span className="min-w-0 truncate">{t("annotations.text")}</span>
				</ChoiceItem>
				<ChoiceItem
					value="image"
					aria-label={t("annotations.image")}
					className={ANNOTATION_TYPE_ITEM_CLASS}
				>
					<ImageIcon className="size-4 shrink-0" />
					<span className="min-w-0 truncate">{t("annotations.image")}</span>
				</ChoiceItem>
				<ChoiceItem
					value="figure"
					aria-label={t("annotations.arrow")}
					className={ANNOTATION_TYPE_ITEM_CLASS}
				>
					<ArrowRight className="size-4 shrink-0" />
					<span className="min-w-0 truncate">{t("annotations.arrow")}</span>
				</ChoiceItem>
				<ChoiceItem
					value="blur"
					aria-label={t("annotations.blur")}
					className={ANNOTATION_TYPE_ITEM_CLASS}
				>
					<SquareDashed className="size-4 shrink-0" />
					<span className="min-w-0 truncate">{t("annotations.blur")}</span>
				</ChoiceItem>
			</ChoiceGroup>
		</InspectorGroup>
	);
}
