import path from "node:path";
import { dialog } from "electron";
import { loadProjectFromPath } from "./ipc/project/manager";
import * as ipc from "./ipcCore/typedIpc";
import {
	focusEditorWindow,
	focusOrCreateMainWindow,
	getExistingEditorWindow,
	openEditorWindow,
	restoreWindowSafely,
} from "./mainWindows";
import { createProjectFileOpenQueue } from "./projectFileOpen";

/** Opens a project file handed over by Finder or the command line. */
async function openProjectFileFromSystem(projectPath: string, isRecording: () => boolean) {
	if (isRecording()) {
		// Loading a project replaces the recording session the HUD is about to finalize.
		console.warn(`[project-open] Ignoring ${projectPath} while recording`);
		return;
	}

	const existingEditorWindow = getExistingEditorWindow();
	if (existingEditorWindow && !existingEditorWindow.webContents.isLoadingMainFrame()) {
		// The editor saves unsaved changes first, as when opening from its project library.
		focusEditorWindow(existingEditorWindow);
		ipc.send(existingEditorWindow.webContents, "open-project-file-request", projectPath);
		return;
	}

	// A thrown error (e.g. the recent-projects list can't be written) must still reach the dialog
	// and the HUD below, or an app launched by this file would be left without a window.
	const result = await loadProjectFromPath(projectPath).catch((error: unknown) => ({
		success: false,
		message: error instanceof Error ? error.message : String(error),
	}));
	if (!result.success) {
		// Show the error before the HUD: creating it while this modal runs aborts the modal.
		await dialog.showMessageBox({
			type: "error",
			title: "Could not open project",
			message: `Framelo could not open ${path.basename(projectPath)}.`,
			detail: result.message,
		});
		focusOrCreateMainWindow();
		return;
	}

	// A new or still-loading editor hydrates from the current project set above.
	if (existingEditorWindow) {
		existingEditorWindow.webContents.reload();
		restoreWindowSafely(existingEditorWindow);
		return;
	}
	openEditorWindow();
}

/**
 * Project files opened from Finder or a command line wait in this queue until the IPC
 * handlers that load them are registered.
 */
export function createSystemProjectOpenQueue(isRecording: () => boolean) {
	return createProjectFileOpenQueue(
		(projectPath) => openProjectFileFromSystem(projectPath, isRecording),
		(error) => console.error("[project-open] Failed to open project file:", error),
	);
}
