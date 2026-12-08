import { useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import { useEditorProject, useEditorRefs } from "../state/editorStore";
import { useLibraryProjectFileActions } from "./useLibraryProjectFileActions";
import { useProjectMenuBindings } from "./useProjectMenuBindings";
import type { useProjectSaveActions } from "./useProjectSaveActions";
import { useReplaceSourceWithMedia } from "./useReplaceSourceWithMedia";

type UseProjectOpenActionsInput = {
	hasUnsavedChanges: boolean;
	applyLoadedProject: (candidate: unknown, path?: string | null) => Promise<boolean>;
	saveProject: ReturnType<typeof useProjectSaveActions>["saveProject"];
	refreshProjectLibrary: () => Promise<void>;
	handleSaveProject: () => Promise<unknown>;
	handleSaveProjectAs: () => Promise<unknown>;
};

/** Opening projects and media from the library, the file picker and the menus. */
export function useProjectOpenActions({
	hasUnsavedChanges,
	applyLoadedProject,
	saveProject,
	refreshProjectLibrary,
	handleSaveProject,
	handleSaveProjectAs,
}: UseProjectOpenActionsInput) {
	const project = useEditorProject();
	const { projectBrowser, videoPlaybackRef, setIsPlaying } = useEditorRefs();
	// Edits are saved, not asked about, before another source replaces them; false when the save failed.
	const saveBeforeReplacingSource = useCallback(async () => {
		if (!hasUnsavedChanges) return true;
		return saveProject(false, { remountPreviewAfterSave: false });
	}, [hasUnsavedChanges, saveProject]);

	/** Loads an opened project file and closes the library; false when the file isn't a project. */
	const showLoadedProject = useCallback(
		async (candidate: unknown, path: string | null) => {
			if (!(await applyLoadedProject(candidate, path))) {
				project.setError("Could not load project: invalid project file format");
				return false;
			}
			projectBrowser.close();
			await refreshProjectLibrary();
			return true;
		},
		[applyLoadedProject, project, projectBrowser, refreshProjectLibrary],
	);

	const handleOpenProjectFromLibrary = useCallback(
		async (projectPath: string) => {
			if (!(await saveBeforeReplacingSource())) return;
			try {
				const result = await window.electronAPI.openProjectFileAtPath(projectPath);
				if (result.canceled) return;
				if (!result.success) {
					project.setError(result.error || result.message || "Failed to load project");
					return;
				}
				if (!(await showLoadedProject(result.project, result.path ?? null))) return;
				return true;
			} catch (error) {
				project.setError(
					`Could not load project: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		},
		[saveBeforeReplacingSource, project, showLoadedProject],
	);

	const replaceSourceWithMedia = useReplaceSourceWithMedia(refreshProjectLibrary);
	const handleImportMediaOrProject = useCallback(async () => {
		if (!(await saveBeforeReplacingSource())) return;
		try {
			const result = await window.electronAPI.openVideoFilePicker({ includeProjects: true });
			if (result.canceled) return;
			if (!result.success) {
				toast.error(result.message || "Failed to import file");
				return;
			}
			if (result.kind === "project" || result.project) {
				if (!(await showLoadedProject(result.project, result.path ?? null))) return;
				toast.success(
					result.path ? `Project loaded from ${result.path}` : "Project loaded",
				);
				return;
			}
			if (!result.path) {
				toast.error("No media file selected");
				return;
			}
			await replaceSourceWithMedia(result.path);
		} catch (error) {
			project.setError(
				`Could not load file: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}, [saveBeforeReplacingSource, showLoadedProject, replaceSourceWithMedia, project]);

	const handleOpenProjectBrowser = useCallback(async () => {
		if (projectBrowser.isOpen()) {
			projectBrowser.close();
			return;
		}
		videoPlaybackRef.current?.pause();
		setIsPlaying(false);
		project.setProjectLibraryLoading(true);
		projectBrowser.open(undefined);
		try {
			if (project.videoPath && !project.error) {
				await saveProject(false, {
					remountPreviewAfterSave: false,
					refreshLibraryAfterSave: false,
				});
			}
		} finally {
			await refreshProjectLibrary();
		}
	}, [
		projectBrowser,
		project.setProjectLibraryLoading,
		refreshProjectLibrary,
		videoPlaybackRef,
		setIsPlaying,
		saveProject,
		project.videoPath,
		project.error,
	]);

	useProjectMenuBindings({
		projectBrowser,
		handleOpenProjectBrowser,
		handleSaveProject,
		handleSaveProjectAs,
		handleOpenProjectFromLibrary,
	});
	const { handleDeleteProjects, handleRenameLibraryProject } = useLibraryProjectFileActions(
		project,
		refreshProjectLibrary,
	);

	return useMemo(
		() => ({
			handleRenameLibraryProject,
			handleOpenProjectFromLibrary,
			handleImportMediaOrProject,
			handleOpenProjectBrowser,
			handleDeleteProjects,
		}),
		[
			handleRenameLibraryProject,
			handleOpenProjectFromLibrary,
			handleImportMediaOrProject,
			handleOpenProjectBrowser,
			handleDeleteProjects,
		],
	);
}
