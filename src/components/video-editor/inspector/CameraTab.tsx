import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { useProjectController } from "../controllers/editorControllers";
import {
	InspectorStack,
	ShowSwitchHeaderActions,
	switchedOffGroupClass,
} from "../controls/primitives";
import {
	useEditorAppearance,
	useEditorPlayback,
	useEditorTimeline,
	useSceneGroup,
} from "../state/editorStore";
import { CameraFootageGroup } from "./CameraFootageGroup";
import { CameraPositionGroup } from "./CameraPositionGroup";
import { CameraShapeGroup } from "./CameraShapeGroup";
import { resetWebcamStyle } from "./cameraShape";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { runFromClick, useResetDefaults } from "./inspectorStore";
import { getInspectorTabLabel } from "./inspectorTabs";

/** Camera tab (the webcam overlay): footage, shape, size and position. */
export function CameraTab() {
	const { value: webcam, onChange: updateWebcam } = useSceneGroup("webcam");
	const { resolvedWebcamVideoUrl } = useEditorAppearance();
	const webcamPreviewSrc = webcam.sourcePath ? resolvedWebcamVideoUrl : null;
	// The webcam crop preview follows the playhead through its own subscription (see
	// playheadBound.tsx), mapped through the clips.
	const { clipRegions } = useEditorTimeline().edit;
	const { isPlaying: webcamPreviewPlaying } = useEditorPlayback();
	const { handleUploadWebcam, handleClearWebcam } = useProjectController().lifecycle;
	const defaultWebcam = useResetDefaults().webcam;
	const tSettings = useScopedT("settings");
	const { t } = useI18n();

	// Footage stays at full strength: it is how the camera gets added or removed.
	const dimmed = switchedOffGroupClass(!webcam.enabled);

	return (
		<InspectorPanel
			tab="camera"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "camera")}
					actions={
						<ShowSwitchHeaderActions
							resetLabel={t("common.actions.reset", "Reset")}
							onReset={() => updateWebcam(resetWebcamStyle(webcam, defaultWebcam))}
							showLabel={tSettings("inspector.showSwitch", "Show")}
							showAriaLabel={tSettings("camera.show", "Show camera")}
							checked={webcam.enabled}
							onCheckedChange={(enabled) => updateWebcam({ enabled })}
						/>
					}
				/>
			}
		>
			<InspectorStack>
				<CameraFootageGroup
					webcam={webcam}
					onUploadWebcam={runFromClick(handleUploadWebcam)}
					onClearWebcam={runFromClick(handleClearWebcam)}
				/>
				<CameraShapeGroup
					className={dimmed}
					webcam={webcam}
					webcamPreviewSrc={webcamPreviewSrc}
					clipRegions={clipRegions}
					webcamPreviewPlaying={webcamPreviewPlaying}
					updateWebcam={updateWebcam}
				/>
				<CameraPositionGroup
					className={dimmed}
					webcam={webcam}
					updateWebcam={updateWebcam}
				/>
			</InspectorStack>
		</InspectorPanel>
	);
}
