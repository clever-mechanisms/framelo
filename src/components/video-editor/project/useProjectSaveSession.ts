import { useCallback, useLayoutEffect, useRef } from "react";
import { createProjectData, type EditorProjectData } from "@/lib/project/projectPersistence";

import type { ProjectState } from "../state/useProjectState";
import { cloneStructured } from "../videoEditorUtils";

/** What a successful project write reports back. */
type SavedProjectResult = { path?: string; projectId?: string };

/**
 * The bookkeeping shared by every kind of project save: refs tracking the project and video that
 * are open right now (a save that finishes after the user switched away must not touch state), the
 * serial save queue, the pending autosave timer, and recording a finished save as the new baseline.
 */
export function useProjectSaveSession({
	currentProjectPath,
	currentSourcePath,
	setCurrentProjectPath,
	setLastSavedSnapshot,
}: {
	currentProjectPath: string | null;
	currentSourcePath: string | null;
	setCurrentProjectPath: ProjectState["setCurrentProjectPath"];
	setLastSavedSnapshot: ProjectState["setLastSavedSnapshot"];
}) {
	const activePathRef = useRef(currentProjectPath);
	const activeSourceRef = useRef(currentSourcePath);
	useLayoutEffect(() => {
		activePathRef.current = currentProjectPath;
	}, [currentProjectPath]);
	useLayoutEffect(() => {
		activeSourceRef.current = currentSourcePath;
	}, [currentSourcePath]);
	const autosaveTimeoutRef = useRef<number | null>(null);
	const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
	const clearPendingAutosave = useCallback(() => {
		if (autosaveTimeoutRef.current !== null) {
			window.clearTimeout(autosaveTimeoutRef.current);
			autosaveTimeoutRef.current = null;
		}
	}, []);
	const queueSave = useCallback((task: () => Promise<boolean>) => {
		const run = saveQueueRef.current.catch(() => undefined).then(task);
		saveQueueRef.current = run.catch(() => undefined);
		return run;
	}, []);

	/** Adopts the written file's path and makes `projectData` the new saved snapshot. */
	const recordSavedProject = useCallback(
		(projectData: EditorProjectData, result: SavedProjectResult) => {
			if (result.path) {
				activePathRef.current = result.path;
				setCurrentProjectPath(result.path);
			}
			setLastSavedSnapshot(
				cloneStructured(
					createProjectData(
						projectData.videoPath,
						projectData.editor,
						result.projectId ?? projectData.projectId ?? null,
					),
				),
			);
		},
		[setCurrentProjectPath, setLastSavedSnapshot],
	);

	return {
		activePathRef,
		activeSourceRef,
		autosaveTimeoutRef,
		clearPendingAutosave,
		queueSave,
		recordSavedProject,
	};
}
