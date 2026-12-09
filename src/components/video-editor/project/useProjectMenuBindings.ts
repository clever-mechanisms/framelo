import { useEffect } from "react";
import type { DialogRequest } from "../state/dialogRequest";

/**
 * Wires the outside ways of reaching project actions: a dashboard request left in localStorage
 * (by another window), the app menu's Load / Save / Save As items, and a project file opened
 * from Finder while this editor is open.
 */
export function useProjectMenuBindings({
	projectBrowser,
	handleOpenProjectBrowser,
	handleSaveProject,
	handleSaveProjectAs,
	handleOpenProjectFromLibrary,
}: {
	projectBrowser: DialogRequest;
	handleOpenProjectBrowser: () => Promise<void>;
	handleSaveProject: () => Promise<unknown>;
	handleSaveProjectAs: () => Promise<unknown>;
	handleOpenProjectFromLibrary: (projectPath: string) => Promise<unknown>;
}) {
	useEffect(() => {
		const openRequestedDashboard = () => {
			if (!localStorage.getItem("framelo.open-dashboard")) return;
			localStorage.removeItem("framelo.open-dashboard");
			if (!projectBrowser.isOpen()) void handleOpenProjectBrowser();
		};
		openRequestedDashboard();
		window.addEventListener("storage", openRequestedDashboard);
		return () => window.removeEventListener("storage", openRequestedDashboard);
	}, [handleOpenProjectBrowser, projectBrowser]);

	useEffect(() => {
		const removeLoad = window.electronAPI.onMenuLoadProject(() => {
			if (!projectBrowser.isOpen()) void handleOpenProjectBrowser();
		});
		const removeSave = window.electronAPI.onMenuSaveProject(handleSaveProject);
		const removeSaveAs = window.electronAPI.onMenuSaveProjectAs(handleSaveProjectAs);
		return () => {
			removeLoad?.();
			removeSave?.();
			removeSaveAs?.();
		};
	}, [handleOpenProjectBrowser, handleSaveProject, handleSaveProjectAs, projectBrowser]);

	// A project double-clicked in Finder while this editor is open replaces the
	// current one the same way as opening it from the project library.
	useEffect(
		() =>
			window.electronAPI.onOpenProjectFileRequest(
				(projectPath) => void handleOpenProjectFromLibrary(projectPath),
			),
		[handleOpenProjectFromLibrary],
	);
}
