import {
	AlignCenterHorizontal as AlignCenter,
	AlignLeft,
	AlignRight,
	TextB as Bold,
	TextItalic as Italic,
	TextUnderline as Underline,
} from "@/components/ui/icons";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { AnnotationTextFx } from "@/lib/scene/textFx/textFx";
import { useScopedT } from "../../../contexts/I18nContext";

const FORMAT_TOGGLE_CLASS = "size-8 min-w-8 p-0";

/** Formatting: weight, slant and underline on the left, alignment on the right. */
export function TextFormatToggles({
	annotation,
	onStyleChange,
	onTextFxChange,
}: {
	annotation: AnnotationRegion;
	onStyleChange: (style: Partial<AnnotationRegion["style"]>) => void;
	onTextFxChange?: (patch: Partial<AnnotationTextFx>) => void;
}) {
	const t = useScopedT("editor");
	return (
		<div className="flex flex-wrap items-center justify-between gap-2">
			<ToggleGroup
				type="multiple"
				value={[
					...(annotation.style.fontWeight === "bold" ? ["bold"] : []),
					...(annotation.style.fontStyle === "italic" ? ["italic"] : []),
					...(annotation.style.textDecoration === "underline" ? ["underline"] : []),
				]}
				size="sm"
				className="justify-start"
			>
				<ToggleGroupItem
					value="bold"
					aria-label={t("annotations.toggleBold")}
					onClick={() => {
						onStyleChange({
							fontWeight: annotation.style.fontWeight === "bold" ? "normal" : "bold",
						});
						// The toggle replaces a preset's numeric weight.
						if (annotation.textFx?.fontWeight != null)
							onTextFxChange?.({ fontWeight: null });
					}}
					className={FORMAT_TOGGLE_CLASS}
				>
					<Bold className="size-4" />
				</ToggleGroupItem>
				<ToggleGroupItem
					value="italic"
					aria-label={t("annotations.toggleItalic")}
					onClick={() =>
						onStyleChange({
							fontStyle:
								annotation.style.fontStyle === "italic" ? "normal" : "italic",
						})
					}
					className={FORMAT_TOGGLE_CLASS}
				>
					<Italic className="size-4" />
				</ToggleGroupItem>
				<ToggleGroupItem
					value="underline"
					aria-label={t("annotations.toggleUnderline")}
					onClick={() =>
						onStyleChange({
							textDecoration:
								annotation.style.textDecoration === "underline"
									? "none"
									: "underline",
						})
					}
					className={FORMAT_TOGGLE_CLASS}
				>
					<Underline className="size-4" />
				</ToggleGroupItem>
			</ToggleGroup>

			<ToggleGroup
				type="single"
				value={annotation.style.textAlign}
				size="sm"
				className="justify-start"
			>
				<ToggleGroupItem
					value="left"
					aria-label={t("annotations.alignLeft")}
					onClick={() => onStyleChange({ textAlign: "left" })}
					className={FORMAT_TOGGLE_CLASS}
				>
					<AlignLeft className="size-4" />
				</ToggleGroupItem>
				<ToggleGroupItem
					value="center"
					aria-label={t("annotations.alignCenter")}
					onClick={() => onStyleChange({ textAlign: "center" })}
					className={FORMAT_TOGGLE_CLASS}
				>
					<AlignCenter className="size-4" />
				</ToggleGroupItem>
				<ToggleGroupItem
					value="right"
					aria-label={t("annotations.alignRight")}
					onClick={() => onStyleChange({ textAlign: "right" })}
					className={FORMAT_TOGGLE_CLASS}
				>
					<AlignRight className="size-4" />
				</ToggleGroupItem>
			</ToggleGroup>
		</div>
	);
}
