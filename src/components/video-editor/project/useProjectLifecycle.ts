import { useCallback, useMemo } from "react";
import {
	createProjectData,
	fromFileUrl,
	normalizeLoadedProjectEditor,
	type ProjectEditorState,
	resolveVideoUrl,
	stripPersistedDevMotionBlurSettings,
	validateProjectData,
} from "@/lib/project/projectPersistence";
import { useEditorProject, useEditorRefs } from "../state/editorStore";
import { cloneStructured } from "../videoEditorUtils";
import { activateProjectMedia } from "./projectEditorStateApply";
import { useProjectWebcamSource } from "./useProjectWebcamSource";

type Input = {
	currentSourcePath: string | null;
	currentPersistedEditorState: Partial<ProjectEditorState>;
	refreshProjectLibrary: () => Promise<void>;
};

/** Opening a project file over the editor store, the project snapshot, and its webcam. */
export function useProjectLifecycle({
	currentSourcePath,
	currentPersistedEditorState,
	refreshProjectLibrary,
}: Input) {
	const project = useEditorProject();
	const {
		freshZoom,
		freshCaptions,
		projectSaveDialog,
		applySessionPresentation,
		openSource,
		rewindPreview,
	} = useEditorRefs();
	const { setError } = project;

	const applyLoadedProject = useCallback(
		async (candidate: unknown, path?: string | null) => {
			if (!validateProjectData(candidate)) return false;
			const loadedProject = candidate;
			const sourcePath = fromFileUrl(loadedProject.videoPath);
			const editor = normalizeLoadedProjectEditor(loadedProject);
			// A new video element even when the project uses the recording already open: the old
			// one would not load it again, so the duration would stay 0 and the timeline empty.
			rewindPreview();
			setError(null);

			freshZoom.awaitRecording(null);
			freshCaptions.awaitRecording(null);
			await activateProjectMedia(
				sourcePath,
				editor.webcam,
				Boolean(path),
				applySessionPresentation,
			);
			const videoUrl = await resolveVideoUrl(sourcePath);
			openSource({
				sourcePath,
				videoUrl,
				edit: {
					kind: "project",
					projectPath: path ?? null,
					editor,
					hasExplicitClipRegions: Array.isArray(loadedProject.editor?.clipRegions),
					savedSnapshot: cloneStructured(
						createProjectData(
							sourcePath,
							stripPersistedDevMotionBlurSettings(editor),
							loadedProject.projectId ?? null,
						),
					),
				},
			});
			await refreshProjectLibrary();
			return true;
		},
		[
			rewindPreview,
			setError,
			freshZoom,
			freshCaptions,
			applySessionPresentation,
			openSource,
			refreshProjectLibrary,
		],
	);

	const lastSavedProjectId = project.lastSavedSnapshot?.projectId ?? null;
	const currentProjectSnapshot = useMemo(
		() =>
			currentSourcePath
				? createProjectData(
						currentSourcePath,
						currentPersistedEditorState,
						lastSavedProjectId,
					)
				: null,
		[currentSourcePath, currentPersistedEditorState, lastSavedProjectId],
	);
	const { syncActiveVideoSource, handleUploadWebcam, handleClearWebcam } =
		useProjectWebcamSource(currentSourcePath);

	return useMemo(
		() => ({
			applyLoadedProject,
			currentProjectSnapshot,
			openProjectSaveDialog: projectSaveDialog.ask,
			syncActiveVideoSource,
			handleUploadWebcam,
			handleClearWebcam,
		}),
		[
			applyLoadedProject,
			currentProjectSnapshot,
			projectSaveDialog,
			syncActiveVideoSource,
			handleUploadWebcam,
			handleClearWebcam,
		],
	);
}
