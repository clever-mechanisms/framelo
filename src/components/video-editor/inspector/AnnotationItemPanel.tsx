import {
	AnnotationDeleteButton,
	AnnotationSettingsPanel,
} from "../annotations/AnnotationSettingsPanel";
import { useEditingController } from "../controllers/editorControllers";
import { InspectorBreadcrumb } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import type { InspectorItemPanelProps } from "./inspectorItem";

/** The selected text, arrow, image or blur annotation, inside the active tab. */
export function AnnotationItemPanel({ item, onBack }: InspectorItemPanelProps<"annotation">) {
	const commands = useEditingController().annotationCommands;
	const annotation = item.region;
	const id = annotation.id;
	return (
		<InspectorPanel
			tab="annotation-item"
			header={<InspectorBreadcrumb item={item} onBack={onBack} />}
			footer={
				<AnnotationDeleteButton
					type={annotation.type}
					onDelete={() => commands.handleAnnotationDelete(id)}
				/>
			}
		>
			<AnnotationSettingsPanel
				annotation={annotation}
				onContentChange={(content) => commands.handleAnnotationContentChange(id, content)}
				onTypeChange={(type) => commands.handleAnnotationTypeChange(id, type)}
				onStyleChange={(style) => commands.handleAnnotationStyleChange(id, style)}
				onFigureDataChange={(figureData) =>
					commands.handleAnnotationFigureDataChange(id, figureData)
				}
				onBlurIntensityChange={(intensity) =>
					commands.handleAnnotationBlurIntensityChange(id, intensity)
				}
				onBlurColorChange={(color) => commands.handleAnnotationBlurColorChange(id, color)}
				onTextFxChange={(patch) => commands.handleAnnotationTextFxChange(id, patch)}
				onApplyTextPreset={(presetId) =>
					commands.handleAnnotationTextPresetApply(id, presetId)
				}
				onMaskEdit={(edit) => commands.handleAnnotationMaskEdit(id, edit)}
			/>
		</InspectorPanel>
	);
}
