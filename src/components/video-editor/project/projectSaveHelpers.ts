import { toast } from "@/components/ui/toast";
import { createProjectData, type EditorProjectData } from "@/lib/project/projectPersistence";
import { moveProjectFolderReferences } from "../dashboard/useProjectFolders";

export type SaveProjectOptions = {
	silent?: boolean;
	remountPreviewAfterSave?: boolean;
	refreshLibraryAfterSave?: boolean;
	captureThumbnail?: boolean;
};

/** `SaveProjectOptions` with every default filled in (a plain save reports, refreshes and remounts). */
export function resolveSaveOptions(
	options: SaveProjectOptions | undefined,
): Required<SaveProjectOptions> {
	return {
		silent: options?.silent ?? false,
		remountPreviewAfterSave: options?.remountPreviewAfterSave ?? true,
		refreshLibraryAfterSave: options?.refreshLibraryAfterSave ?? true,
		captureThumbnail: options?.captureThumbnail ?? true,
	};
}

/** The source video's file name without its extension, or a timestamped fallback. */
function projectFileNameBase(sourcePath: string): string {
	return (
		sourcePath
			.split("/")
			.pop()
			?.replace(/\.[^.]+$/, "") || `project-${Date.now()}`
	);
}

/** A new project file in the Projects folder, or an overwrite of the open one at `targetPath`. */
export function writeProjectFile({
	projectData,
	sourcePath,
	targetPath,
	thumbnail,
	displayName,
}: {
	projectData: EditorProjectData;
	sourcePath: string;
	targetPath: string | undefined;
	thumbnail: string | undefined;
	displayName: string;
}) {
	if (targetPath) {
		return window.electronAPI.saveProjectFile(
			projectData,
			projectFileNameBase(sourcePath),
			targetPath,
			thumbnail,
		);
	}
	return window.electronAPI.createProjectFile(projectData, thumbnail, displayName);
}

/**
 * The project data to write for `sourcePath`: the live snapshot when it belongs to that video,
 * otherwise one rebuilt from the persisted editor state under the last saved project id.
 */
export function resolveProjectDataForSave(
	sourcePath: string,
	currentProjectSnapshot: EditorProjectData | null,
	currentPersistedEditorState: Parameters<typeof createProjectData>[1],
	lastSavedSnapshot: EditorProjectData | null,
): EditorProjectData {
	return currentProjectSnapshot?.videoPath === sourcePath
		? currentProjectSnapshot
		: createProjectData(
				sourcePath,
				currentPersistedEditorState,
				lastSavedSnapshot?.projectId ?? null,
			);
}

/** Points library folder references at a renamed project's new path (no-op when it didn't move). */
export function moveRenamedProjectReferences(
	previousPath: string | null,
	nextPath: string | undefined,
): void {
	if (!previousPath || !nextPath || previousPath === nextPath) return;
	try {
		moveProjectFolderReferences(previousPath, nextPath);
	} catch {
		toast.error("Project renamed, but library preferences could not be updated");
	}
}
