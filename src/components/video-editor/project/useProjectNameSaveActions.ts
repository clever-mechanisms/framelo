import { type RefObject, useCallback, useRef } from "react";
import { flushSync } from "react-dom";
import { toast } from "@/components/ui/toast";
import type { createProjectData, EditorProjectData } from "@/lib/project/projectPersistence";
import type { ProjectState } from "../state/useProjectState";
import { getErrorMessage } from "../videoEditorUtils";
import { moveRenamedProjectReferences, resolveProjectDataForSave } from "./projectSaveHelpers";
import type { useProjectSaveSession } from "./useProjectSaveSession";

type SaveSession = ReturnType<typeof useProjectSaveSession>;

type UseSaveProjectWithNameInput = {
	session: SaveSession;
	currentSourcePath: string | null;
	currentProjectSnapshot: EditorProjectData | null;
	currentPersistedEditorState: Parameters<typeof createProjectData>[1];
	lastSavedSnapshot: EditorProjectData | null;
	captureProjectThumbnail: () => Promise<string | null>;
	refreshProjectLibrary: () => Promise<void>;
	remountPreview: () => void;
};

/** Saves the open project under a user-chosen name, renaming its file or writing a copy. */
function useSaveProjectWithName({
	session,
	currentSourcePath,
	currentProjectSnapshot,
	currentPersistedEditorState,
	lastSavedSnapshot,
	captureProjectThumbnail,
	refreshProjectLibrary,
	remountPreview,
}: UseSaveProjectWithNameInput) {
	const { activePathRef, activeSourceRef, clearPendingAutosave, queueSave, recordSavedProject } =
		session;
	return useCallback(
		async (name: string, mode: "rename" | "copy" = "rename") => {
			const trimmedName = name.trim();
			if (!trimmedName) {
				toast.error("Project name is required");
				return false;
			}
			if (!currentSourcePath) {
				toast.error("No video loaded");
				return false;
			}
			clearPendingAutosave();
			return queueSave(async () => {
				if (activeSourceRef.current !== currentSourcePath) return false;
				try {
					const projectData = resolveProjectDataForSave(
						currentSourcePath,
						currentProjectSnapshot,
						currentPersistedEditorState,
						lastSavedSnapshot,
					);
					const previousPath = activePathRef.current;
					const result = await window.electronAPI.saveProjectFileNamed(
						projectData,
						trimmedName,
						await captureProjectThumbnail(),
						mode,
					);
					if (result.canceled) {
						toast.info("Project save canceled");
						return false;
					}
					if (!result.success) {
						toast.error(result.message || "Failed to save project");
						return false;
					}
					if (activeSourceRef.current !== currentSourcePath) return true;
					if (mode === "rename") moveRenamedProjectReferences(previousPath, result.path);
					recordSavedProject(projectData, result);
					await refreshProjectLibrary();

					return true;
				} finally {
					remountPreview();
				}
			});
		},
		[
			activePathRef,
			activeSourceRef,
			clearPendingAutosave,
			queueSave,
			recordSavedProject,
			currentSourcePath,
			currentProjectSnapshot,
			currentPersistedEditorState,
			lastSavedSnapshot,
			captureProjectThumbnail,
			refreshProjectLibrary,
			remountPreview,
		],
	);
}

type UseProjectNameSaveActionsInput = UseSaveProjectWithNameInput & {
	project: ProjectState;
	projectDisplayName: string;
	projectNameInputRef: RefObject<HTMLInputElement | null>;
};

/** Focuses and selects a name field so the user can correct it after a failed save. */
export function refocusNameInput(inputRef: RefObject<HTMLInputElement | null>) {
	inputRef.current?.focus();
	inputRef.current?.select();
}

/** The "Save project" dialog's named copy and the inline project-name editor (renames). */
export function useProjectNameSaveActions({
	project,
	projectDisplayName,
	projectNameInputRef,
	...saveInput
}: UseProjectNameSaveActionsInput) {
	const {
		projectNameDraft,
		setProjectNameDraft,
		setIsEditingProjectName,
		setIsSavingProjectName,
	} = project;
	const savingNameRef = useRef(false);
	const saveProjectWithName = useSaveProjectWithName(saveInput);

	/** Writes a named copy ("Save project" dialog); false when it was not saved. */
	const saveProjectCopy = useCallback(
		(name: string) => saveProjectWithName(name, "copy"),
		[saveProjectWithName],
	);

	const closeProjectNameEditor = useCallback(() => {
		setProjectNameDraft(projectDisplayName);
		setIsEditingProjectName(false);
	}, [setProjectNameDraft, setIsEditingProjectName, projectDisplayName]);
	const handleProjectNameSubmit = useCallback(
		async (event?: React.SubmitEvent<HTMLFormElement>) => {
			event?.preventDefault();
			const name = projectNameDraft.trim();
			if (savingNameRef.current) return;
			if (!name || name === projectDisplayName) return closeProjectNameEditor();
			savingNameRef.current = true;
			setIsSavingProjectName(true);
			let saved = false;
			try {
				saved = await saveProjectWithName(name, "rename");
			} catch (error) {
				toast.error(getErrorMessage(error));
			} finally {
				flushSync(() => setIsSavingProjectName(false));
				savingNameRef.current = false;
			}
			if (saved) setIsEditingProjectName(false);
			else refocusNameInput(projectNameInputRef);
		},
		[
			projectNameDraft,
			projectDisplayName,
			setIsSavingProjectName,
			setIsEditingProjectName,
			projectNameInputRef,
			closeProjectNameEditor,
			saveProjectWithName,
		],
	);

	return { saveProjectCopy, closeProjectNameEditor, handleProjectNameSubmit };
}
