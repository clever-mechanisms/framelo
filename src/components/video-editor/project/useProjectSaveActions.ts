import { type RefObject, useCallback, useMemo, useRef } from "react";
import { toast } from "@/components/ui/toast";
import type { createProjectData, EditorProjectData } from "@/lib/project/projectPersistence";
import type { DialogRequest } from "../state/dialogRequest";
import type { ProjectState } from "../state/useProjectState";
import { getErrorMessage } from "../videoEditorUtils";
import {
	resolveProjectDataForSave,
	resolveSaveOptions,
	type SaveProjectOptions,
	writeProjectFile,
} from "./projectSaveHelpers";
import { useProjectAutosave } from "./useProjectAutosave";
import { useProjectNameSaveActions } from "./useProjectNameSaveActions";
import { useProjectSaveSession } from "./useProjectSaveSession";

type UseProjectSaveActionsInput = {
	project: ProjectState;
	currentSourcePath: string | null;
	currentProjectSnapshot: EditorProjectData | null;
	currentPersistedEditorState: Parameters<typeof createProjectData>[1];
	projectDisplayName: string;
	hasUnsavedChanges: boolean;
	projectNameInputRef: RefObject<HTMLInputElement | null>;
	openProjectSaveDialog: (initialName: string) => Promise<boolean>;
	captureProjectThumbnail: () => Promise<string | null>;
	refreshProjectLibrary: () => Promise<void>;
	remountPreview: () => void;
	/** Closed after a Save As from the project library. */
	projectBrowser: DialogRequest;
};

export function useProjectSaveActions({
	project,
	currentSourcePath,
	currentProjectSnapshot,
	currentPersistedEditorState,
	projectDisplayName,
	hasUnsavedChanges,
	projectNameInputRef,
	openProjectSaveDialog,
	captureProjectThumbnail,
	refreshProjectLibrary,
	remountPreview,
	projectBrowser,
}: UseProjectSaveActionsInput) {
	const { currentProjectPath, lastSavedSnapshot, setCurrentProjectPath, setLastSavedSnapshot } =
		project;
	const session = useProjectSaveSession({
		currentProjectPath,
		currentSourcePath,
		setCurrentProjectPath,
		setLastSavedSnapshot,
	});
	const { activePathRef, activeSourceRef, clearPendingAutosave, queueSave, recordSavedProject } =
		session;
	// Autosave runs after every edit, so a project that keeps failing to save is reported once
	// (until a save succeeds) rather than on every change. Explicit saves always report.
	const reportedAutosaveFailureRef = useRef<string | null>(null);

	/** Writes the open project to its file (a new one in the Projects folder when unsaved). */
	const writeCurrentProject = useCallback(
		async (sourcePath: string, options?: SaveProjectOptions) => {
			const { silent, captureThumbnail, refreshLibraryAfterSave, remountPreviewAfterSave } =
				resolveSaveOptions(options);
			const targetPath = activePathRef.current ?? undefined;
			const reportFailure = (message: string) => {
				if (silent) {
					const failureKey = targetPath ?? "";
					if (reportedAutosaveFailureRef.current === failureKey) return;
					reportedAutosaveFailureRef.current = failureKey;
				}
				toast.error(message);
			};
			try {
				const projectData = resolveProjectDataForSave(
					sourcePath,
					currentProjectSnapshot,
					currentPersistedEditorState,
					lastSavedSnapshot,
				);
				const thumbnail = captureThumbnail
					? ((await captureProjectThumbnail()) ?? undefined)
					: undefined;
				const result = await writeProjectFile({
					projectData,
					sourcePath,
					targetPath,
					thumbnail,
					displayName: projectDisplayName,
				});
				if (result.canceled) {
					if (!silent) toast.info("Project save canceled");
					return false;
				}
				if (!result.success) {
					reportFailure(result.message || "Failed to save project");
					return false;
				}
				reportedAutosaveFailureRef.current = null;

				if (activeSourceRef.current !== sourcePath) return true;
				recordSavedProject(projectData, result);
				if (refreshLibraryAfterSave) await refreshProjectLibrary();

				return true;
			} catch (error) {
				reportFailure(`Could not save project: ${getErrorMessage(error)}`);
				return false;
			} finally {
				if (remountPreviewAfterSave) remountPreview();
			}
		},
		[
			activePathRef,
			activeSourceRef,
			recordSavedProject,
			currentProjectSnapshot,
			currentPersistedEditorState,
			lastSavedSnapshot,
			projectDisplayName,
			captureProjectThumbnail,
			refreshProjectLibrary,
			remountPreview,
		],
	);

	const saveProject = useCallback(
		async (forceSaveAs: boolean, options?: SaveProjectOptions) => {
			clearPendingAutosave();
			if (forceSaveAs) return openProjectSaveDialog(projectDisplayName || "Untitled Project");
			return queueSave(async () => {
				if (activeSourceRef.current !== currentSourcePath) return false;
				if (!currentSourcePath) {
					if (!options?.silent) toast.error("No video loaded");
					return false;
				}
				return writeCurrentProject(currentSourcePath, options);
			});
		},
		[
			activeSourceRef,
			clearPendingAutosave,
			queueSave,
			currentSourcePath,
			openProjectSaveDialog,
			projectDisplayName,
			writeCurrentProject,
		],
	);

	useProjectAutosave({
		loading: project.loading,
		currentSourcePath,
		hasUnsavedChanges,
		saveProject,
		autosaveTimeoutRef: session.autosaveTimeoutRef,
		clearPendingAutosave,
	});

	const { saveProjectCopy, closeProjectNameEditor, handleProjectNameSubmit } =
		useProjectNameSaveActions({
			project,
			projectDisplayName,
			projectNameInputRef,
			session,
			currentSourcePath,
			currentProjectSnapshot,
			currentPersistedEditorState,
			lastSavedSnapshot,
			captureProjectThumbnail,
			refreshProjectLibrary,
			remountPreview,
		});
	const handleSaveProject = useCallback(() => saveProject(false), [saveProject]);
	const handleSaveProjectAs = useCallback(async () => {
		if (await saveProject(true)) projectBrowser.close();
	}, [saveProject, projectBrowser]);

	return useMemo(
		() => ({
			saveProject,
			handleSaveProject,
			handleSaveProjectAs,
			saveProjectCopy,
			closeProjectNameEditor,
			handleProjectNameSubmit,
		}),
		[
			saveProject,
			handleSaveProject,
			handleSaveProjectAs,
			saveProjectCopy,
			closeProjectNameEditor,
			handleProjectNameSubmit,
		],
	);
}
