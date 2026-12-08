import path from "node:path";
import { dialog, shell } from "electron";
import { PROJECT_FILE_EXTENSIONS } from "../../ipcCore/constants";
import { ipcState, setCurrentProjectPath } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { normalizePath } from "../../ipcCore/utils";
import { getProjectBackupPath } from "../project/atomicSave";
import {
	createUntitledProject,
	getUntitledProjectBaseName,
} from "../project/createUntitledProject";
import {
	getProjectsDir,
	getProjectThumbnailPath,
	loadProjectFromPath,
	loadRecentProjectPaths,
	rememberRecentProject,
	saveProjectThumbnail,
	saveRecentProjectPaths,
} from "../project/manager";
import { listProjectLibraryEntries, readProjectPreview } from "../project/projectLibrary";
import {
	ensureProjectDataHasProjectId,
	saveNamedProjectFile,
	saveProjectFile,
} from "../project/projectSave";
import { persistRecentMetadata } from "../project/recentMetadata";
import { renameLibraryProject } from "../project/renameLibraryProject";
import { trashLibraryProjects } from "../project/trashProjects";

/** Saving, opening and creating project files. */
function registerProjectFileHandlers() {
	ipc.handle(
		"save-project-file",
		(
			_,
			projectData: unknown,
			suggestedName?: string,
			existingProjectPath?: string,
			thumbnailDataUrl?: string | null,
		) => saveProjectFile(projectData, suggestedName, existingProjectPath, thumbnailDataUrl),
	);

	ipc.handle(
		"save-project-file-named",
		(
			_,
			projectData: unknown,
			projectName: string,
			thumbnailDataUrl?: string | null,
			mode?: unknown,
		) => saveNamedProjectFile(projectData, projectName, thumbnailDataUrl, mode),
	);

	ipc.handle("load-project-file", async () => {
		try {
			const projectsDir = await getProjectsDir();
			const result = await dialog.showOpenDialog({
				title: "Open Framelo Project",
				defaultPath: projectsDir,
				// Only project files: anything else could be opened but never saved back.
				filters: [
					{
						name: "Framelo Project",
						extensions: [...PROJECT_FILE_EXTENSIONS],
					},
				],
				properties: ["openFile"],
			});

			if (result.canceled || result.filePaths.length === 0) {
				return { success: false, canceled: true, message: "Open project canceled" };
			}

			return await loadProjectFromPath(result.filePaths[0]);
		} catch (error) {
			console.error("Failed to load project file:", error);
			return {
				success: false,
				message: "Failed to load project file",
				error: String(error),
			};
		}
	});

	ipc.handle("load-current-project-file", async () => {
		try {
			if (!ipcState.currentProjectPath) {
				return { success: false, message: "No active project" };
			}

			return await loadProjectFromPath(ipcState.currentProjectPath);
		} catch (error) {
			console.error("Failed to load current project file:", error);
			return {
				success: false,
				message: "Failed to load current project file",
				error: String(error),
			};
		}
	});

	ipc.handle("open-project-file-at-path", async (_, filePath: string) => {
		try {
			return await loadProjectFromPath(filePath);
		} catch (error) {
			console.error("Failed to open project file at path:", error);
			return {
				success: false,
				message: "Failed to open project file",
				error: String(error),
			};
		}
	});

	ipc.handle(
		"create-project-file",
		async (
			_,
			projectData: unknown,
			thumbnailDataUrl?: string | null,
			untitledName?: unknown,
		) => {
			try {
				const prepared = ensureProjectDataHasProjectId(projectData);
				const target = await createUntitledProject(
					await getProjectsDir(),
					JSON.stringify(prepared.projectData, null, 2),
					getUntitledProjectBaseName(untitledName),
				);
				setCurrentProjectPath(target);
				const warning = await persistRecentMetadata(() => rememberRecentProject(target));
				try {
					await saveProjectThumbnail(target, thumbnailDataUrl);
				} catch (error) {
					console.warn("Could not save project thumbnail", error);
				}
				return { success: true, path: target, projectId: prepared.projectId, warning };
			} catch (error) {
				return { success: false, message: String(error) };
			}
		},
	);
}

/** The project library: listing, previews, renaming and trashing projects. */
function registerProjectLibraryHandlers() {
	ipc.handle("rename-library-project", async (_, source: string, name: string) => {
		try {
			const entries = await listProjectLibraryEntries();
			const target = await renameLibraryProject(
				source,
				name,
				entries.entries.map((entry) => entry.path),
				(value) => [getProjectThumbnailPath(value), getProjectBackupPath(value)],
			);
			if (
				ipcState.currentProjectPath &&
				normalizePath(ipcState.currentProjectPath) === normalizePath(source)
			)
				setCurrentProjectPath(target);
			const warning = await persistRecentMetadata(() => rememberRecentProject(target));
			return { success: true, path: target, warning };
		} catch (error) {
			return { success: false, error: String(error) };
		}
	});
	ipc.handle("get-project-preview", async (_, projectPath: string) => {
		try {
			return { success: true as const, value: await readProjectPreview(projectPath) };
		} catch (error) {
			return { success: false as const, error: String(error) };
		}
	});
	ipc.handle("get-projects-directory", async () => {
		try {
			return {
				success: true,
				path: await getProjectsDir(),
			};
		} catch (error) {
			return {
				success: false,
				error: String(error),
			};
		}
	});

	ipc.handle("list-project-files", async (event) => {
		try {
			const library = await listProjectLibraryEntries((ready) => {
				if (!event.sender.isDestroyed())
					ipc.send(event.sender, "project-library-thumbnail-ready", ready);
			});
			return {
				success: true,
				projectsDir: library.projectsDir,
				entries: library.entries,
			};
		} catch (error) {
			return {
				success: false,
				projectsDir: null,
				entries: [],
				error: String(error),
			};
		}
	});

	ipc.handle("trash-project-files", async (_, paths: unknown) => {
		try {
			const result = await trashLibraryProjects(paths, {
				list: listProjectLibraryEntries,
				trash: (filePath) => shell.trashItem(filePath),
				thumbnailPath: getProjectThumbnailPath,
			});
			if (
				ipcState.currentProjectPath &&
				result.deleted.includes(path.resolve(ipcState.currentProjectPath))
			)
				setCurrentProjectPath(null);
			const warning = await persistRecentMetadata(async () =>
				saveRecentProjectPaths(
					(await loadRecentProjectPaths()).filter(
						(p) => !result.deleted.includes(path.resolve(p)),
					),
				),
			);
			return { success: result.errors.length === 0, ...result, warning };
		} catch (error) {
			return { success: false, deleted: [], errors: [String(error)] };
		}
	});
}

export function registerProjectHandlers() {
	registerProjectFileHandlers();
	registerProjectLibraryHandlers();
}
