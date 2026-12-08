import { useEffect } from "react";
import { sceneSettingsToProjectFields } from "@/lib/scene/sceneProjectFields";
import { saveEditorPreferences } from "../presets/editorPreferences";
import { useEditorAppearance, useEditorSession } from "../state/editorStore";

/** Saves the editor preferences (look, motion, webcam style, aspect ratio, whisper) as they change. */
export function useEditorPreferencesPersistence() {
	const { settings, aspectRatio, autoApplyFreshRecordingAutoZooms } = useEditorAppearance();
	const { whisperExecutablePath, whisperModelPath } = useEditorSession();
	// Preferences keep the look, cursor, camera motion and webcam style, not the crop or the
	// keystroke overlay; saveEditorPreferences drops the keys it does not keep.
	const { frame, camera, zoomMotionBlur, cursor, webcam } = settings;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the groups preferences keep are the triggers.
	useEffect(() => {
		saveEditorPreferences({
			...sceneSettingsToProjectFields(settings),
			autoApplyFreshRecordingAutoZooms,
			aspectRatio,
			whisperExecutablePath,
			whisperModelPath,
		});
	}, [
		frame,
		camera,
		zoomMotionBlur,
		cursor,
		webcam,
		autoApplyFreshRecordingAutoZooms,
		aspectRatio,
		whisperExecutablePath,
		whisperModelPath,
	]);
}
