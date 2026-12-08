import { type RefObject, useEffect } from "react";
import type { SaveProjectOptions } from "./projectSaveHelpers";

const PROJECT_AUTOSAVE_DELAY_MS = 500;

/**
 * Keeps the main process informed about unsaved changes, saves when it asks before closing, and
 * autosaves shortly after each edit while a video is loaded.
 */
export function useProjectAutosave({
	loading,
	currentSourcePath,
	hasUnsavedChanges,
	saveProject,
	autosaveTimeoutRef,
	clearPendingAutosave,
}: {
	loading: boolean;
	currentSourcePath: string | null;
	hasUnsavedChanges: boolean;
	saveProject: (forceSaveAs: boolean, options?: SaveProjectOptions) => Promise<boolean>;
	autosaveTimeoutRef: RefObject<number | null>;
	clearPendingAutosave: () => void;
}) {
	useEffect(() => {
		window.electronAPI.setHasUnsavedChanges(hasUnsavedChanges);
	}, [hasUnsavedChanges]);
	useEffect(
		() => window.electronAPI.onRequestSaveBeforeClose(() => saveProject(false)),
		[saveProject],
	);
	useEffect(() => {
		if (loading || !currentSourcePath || !hasUnsavedChanges) {
			clearPendingAutosave();
			return;
		}
		autosaveTimeoutRef.current = window.setTimeout(() => {
			autosaveTimeoutRef.current = null;
			void saveProject(false, {
				silent: true,
				remountPreviewAfterSave: false,
				refreshLibraryAfterSave: false,
				captureThumbnail: false,
			});
		}, PROJECT_AUTOSAVE_DELAY_MS);
		return clearPendingAutosave;
	}, [
		autosaveTimeoutRef,
		clearPendingAutosave,
		hasUnsavedChanges,
		saveProject,
		loading,
		currentSourcePath,
	]);
	useEffect(() => clearPendingAutosave, [clearPendingAutosave]);
}
