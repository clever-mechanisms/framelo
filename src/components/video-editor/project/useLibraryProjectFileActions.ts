import { useCallback } from "react";
import { toast } from "@/components/ui/toast";
import type { ProjectState } from "../state/useProjectState";

/**
 * Trashing and renaming project files from the library, keeping the open project's path (and
 * saved snapshot) consistent when it is one of them.
 */
export function useLibraryProjectFileActions(
	project: ProjectState,
	refreshProjectLibrary: () => Promise<void>,
) {
	const handleDeleteProjects = useCallback(
		async (paths: string[]) => {
			const result = await window.electronAPI.trashProjectFiles(paths);
			if (project.currentProjectPath && result.deleted.includes(project.currentProjectPath)) {
				project.setCurrentProjectPath(null);
				project.setLastSavedSnapshot(null);
			}
			await refreshProjectLibrary();
			if (result.errors.length) toast.error(result.errors.join("\n"));
			return result.deleted;
		},
		[project, refreshProjectLibrary],
	);
	const handleRenameLibraryProject = useCallback(
		async (path: string, name: string) => {
			const result = await window.electronAPI.renameLibraryProject(path, name);
			if (!result.success || !result.path)
				throw new Error(result.error || "Could not rename project");
			if (project.currentProjectPath === path) project.setCurrentProjectPath(result.path);
			await refreshProjectLibrary();
			return result.path;
		},
		[project, refreshProjectLibrary],
	);

	return { handleDeleteProjects, handleRenameLibraryProject };
}
