import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { dialog } from "electron";
import {
	hasProjectFileExtension,
	stripProjectFileExtension,
} from "../../../src/lib/projectFileExtension";
import { PROJECT_FILE_EXTENSION } from "../../ipcCore/constants";
import { ipcState, setCurrentProjectPath } from "../../ipcCore/state";
import { parseJsonWithByteOrderMark } from "../../ipcCore/utils";
import { getProjectBackupPath, writeProjectFileAtomically } from "./atomicSave";
import {
	getProjectsDir,
	getProjectThumbnailPath,
	isPathInsideDirectory,
	isTrustedProjectPath,
	loadRecentProjectPaths,
	rememberRecentProject,
	saveProjectThumbnail,
	saveRecentProjectPaths,
} from "./manager";
import { resolveComparablePath, resolveNamedProjectSavePath } from "./projectSavePath";

/** `value` without trailing dots and spaces (a scan, so long runs can't backtrack). */
function trimTrailingDotsAndSpaces(value: string) {
	let end = value.length;
	while (end > 0 && (value[end - 1] === "." || value[end - 1] === " ")) end--;
	return value.slice(0, end);
}

/**
 * Produces a filesystem-safe project base name without the project extension.
 */
function normalizeProjectSaveName(projectName?: string | null) {
	if (typeof projectName !== "string") {
		return null;
	}

	const trimmedName = projectName.trim();
	if (!trimmedName) {
		return null;
	}

	const withoutExtension = stripProjectFileExtension(trimmedName);
	const withoutInvalidFilesystemChars = withoutExtension.replaceAll(/[<>:"/\\|?*]/g, "");
	const withoutControlChars = Array.from(withoutInvalidFilesystemChars)
		.filter((character) => (character.codePointAt(0) ?? 0) > 31)
		.join("");
	const sanitizedName = trimTrailingDotsAndSpaces(
		withoutControlChars.replaceAll(/\s+/g, " "),
	).trim();

	return sanitizedName || null;
}

type NamedProjectSaveMode = "rename" | "copy";

function normalizeNamedProjectSaveMode(value: unknown): NamedProjectSaveMode {
	return value === "copy" ? "copy" : "rename";
}

/**
 * Extracts the persisted source video path from a saved project payload.
 */
function getProjectVideoPath(projectData: unknown) {
	if (!projectData || typeof projectData !== "object") {
		return null;
	}

	const candidate = projectData as { videoPath?: unknown };
	return typeof candidate.videoPath === "string" ? candidate.videoPath : null;
}

function getProjectId(projectData: unknown) {
	if (!projectData || typeof projectData !== "object") {
		return null;
	}

	const candidate = projectData as { projectId?: unknown };
	return typeof candidate.projectId === "string" && candidate.projectId.trim().length > 0
		? candidate.projectId
		: null;
}

function withProjectId(projectData: unknown, projectId: string) {
	if (!projectData || typeof projectData !== "object" || Array.isArray(projectData)) {
		return projectData;
	}

	return {
		...projectData,
		projectId,
	};
}

function withNewProjectId(projectData: unknown) {
	const projectId = randomUUID();
	return {
		projectId,
		projectData: withProjectId(projectData, projectId),
	};
}

export function ensureProjectDataHasProjectId(projectData: unknown) {
	const existingProjectId = getProjectId(projectData);
	if (existingProjectId) {
		return {
			projectId: existingProjectId,
			projectData,
		};
	}

	return withNewProjectId(projectData);
}

/**
 * Prevents a named save from silently overwriting a different project file.
 */
async function ensureNamedProjectSaveDoesNotOverwriteDifferentProject(
	targetProjectPath: string,
	projectData: unknown,
	activeProjectPath?: string | null,
) {
	try {
		await fs.stat(targetProjectPath);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
			return { success: true };
		}
		throw error;
	}

	const targetResolvedPath = await resolveComparablePath(targetProjectPath);
	if (activeProjectPath) {
		const activeResolvedPath = await resolveComparablePath(activeProjectPath);
		if (activeResolvedPath === targetResolvedPath) {
			return { success: true };
		}
	}

	const incomingProjectId = getProjectId(projectData);
	const incomingVideoPath = getProjectVideoPath(projectData);

	try {
		const existingProjectRaw = await fs.readFile(targetProjectPath, "utf-8");
		const existingProjectData = parseJsonWithByteOrderMark(existingProjectRaw);
		const existingProjectId = getProjectId(existingProjectData);
		const existingVideoPath = getProjectVideoPath(existingProjectData);

		if (existingProjectId && incomingProjectId) {
			if (existingProjectId === incomingProjectId) {
				return { success: true };
			}

			return {
				success: false,
				message: "A different project already uses this name",
			};
		}

		if (existingVideoPath && incomingVideoPath && existingVideoPath !== incomingVideoPath) {
			return {
				success: false,
				message: "A different project already uses this name",
			};
		}

		if (!existingProjectId && !incomingProjectId && existingVideoPath && incomingVideoPath) {
			return {
				success: false,
				message: "Unable to verify project identity for the chosen name",
			};
		}

		return {
			success: false,
			message: "Unable to verify project identity for the chosen name",
		};
	} catch (error) {
		console.error("Failed to verify existing named project before overwrite:", error);
		return {
			success: false,
			message: "Unable to verify project identity for the chosen name",
		};
	}
}

/** The existing project path a plain save may write back to, or null when it isn't trusted. */
function resolveTrustedExistingProjectPath(
	existingProjectPath: string | undefined,
	projectsDir: string,
) {
	return existingProjectPath &&
		hasProjectFileExtension(existingProjectPath) &&
		(isTrustedProjectPath(existingProjectPath) ||
			isPathInsideDirectory(existingProjectPath, projectsDir))
		? path.resolve(existingProjectPath)
		: null;
}

/** Writes a saved project, makes it the active one and records its thumbnail and recents entry. */
async function writeSavedProject(
	filePath: string,
	projectData: unknown,
	thumbnailDataUrl?: string | null,
) {
	await writeProjectFileAtomically(filePath, JSON.stringify(projectData, null, 2));
	setCurrentProjectPath(filePath);
	await saveProjectThumbnail(filePath, thumbnailDataUrl);
	await rememberRecentProject(filePath);
}

/** `save-project-file`: writes back to a trusted project path, or asks where to save. */
export async function saveProjectFile(
	projectData: unknown,
	suggestedName?: string,
	existingProjectPath?: string,
	thumbnailDataUrl?: string | null,
) {
	try {
		const projectsDir = await getProjectsDir();
		const preparedProject = ensureProjectDataHasProjectId(projectData);
		const trustedExistingProjectPath = resolveTrustedExistingProjectPath(
			existingProjectPath,
			projectsDir,
		);

		if (trustedExistingProjectPath) {
			await writeSavedProject(
				trustedExistingProjectPath,
				preparedProject.projectData,
				thumbnailDataUrl,
			);
			return {
				success: true,
				path: trustedExistingProjectPath,
				projectId: preparedProject.projectId,
				message: "Project saved successfully",
			};
		}

		if (existingProjectPath) {
			return {
				success: false,
				message: "Project path is no longer trusted. Use Save As to choose a project file.",
			};
		}

		const safeName = normalizeProjectSaveName(suggestedName) || `project-${Date.now()}`;
		const defaultName = `${safeName}.${PROJECT_FILE_EXTENSION}`;

		const result = await dialog.showSaveDialog({
			title: "Save Framelo Project",
			defaultPath: path.join(projectsDir, defaultName),
			filters: [{ name: "Framelo Project", extensions: [PROJECT_FILE_EXTENSION] }],
			properties: ["createDirectory", "showOverwriteConfirmation"],
		});

		if (result.canceled || !result.filePath) {
			return {
				success: false,
				canceled: true,
				message: "Save project canceled",
			};
		}

		await writeSavedProject(result.filePath, preparedProject.projectData, thumbnailDataUrl);

		return {
			success: true,
			path: result.filePath,
			projectId: preparedProject.projectId,
			message: "Project saved successfully",
		};
	} catch (error) {
		console.error("Failed to save project file:", error);
		return {
			success: false,
			message: "Failed to save project file",
			error: String(error),
		};
	}
}

/**
 * The active project a named save may rename. Only a project file is ever renamed (and so
 * removed): never a file such as a `.json` that was opened as a project.
 */
function getRenamableActiveProjectPath() {
	return isTrustedProjectPath(ipcState.currentProjectPath) &&
		ipcState.currentProjectPath &&
		hasProjectFileExtension(ipcState.currentProjectPath)
		? ipcState.currentProjectPath
		: null;
}

/**
 * Removes the old name of a renamed project once the new file is written: the project file and
 * its thumbnail, its backup (moved along unless the target keeps its own) and its recents entry.
 */
async function removeRenamedProjectSource(
	activeProjectPath: string,
	activeResolvedPath: string | null,
	targetProjectPath: string,
) {
	await fs.unlink(activeProjectPath).catch((unlinkError: NodeJS.ErrnoException) => {
		if (unlinkError.code !== "ENOENT") {
			throw unlinkError;
		}
	});
	await fs.rm(getProjectThumbnailPath(activeProjectPath), { force: true }).catch(() => undefined);
	// The previous generation moves with the project, as in a library rename,
	// unless the target already keeps its own.
	const previousBackupPath = getProjectBackupPath(activeProjectPath);
	await fs
		.copyFile(
			previousBackupPath,
			getProjectBackupPath(targetProjectPath),
			fsConstants.COPYFILE_EXCL,
		)
		.catch(() => undefined);
	await fs.rm(previousBackupPath, { force: true }).catch(() => undefined);

	const recentProjectPaths = await loadRecentProjectPaths();
	const filteredRecentProjectPaths: string[] = [];
	for (const recentProjectPath of recentProjectPaths) {
		const recentResolvedPath = await resolveComparablePath(recentProjectPath);
		if (recentResolvedPath !== activeResolvedPath) {
			filteredRecentProjectPaths.push(recentProjectPath);
		}
	}
	await saveRecentProjectPaths(filteredRecentProjectPaths);
}

/** `save-project-file-named`: saves (renames or copies) the project under a chosen name. */
export async function saveNamedProjectFile(
	projectData: unknown,
	projectName: string,
	thumbnailDataUrl?: string | null,
	mode?: unknown,
) {
	try {
		const normalizedProjectName = normalizeProjectSaveName(projectName);
		if (!normalizedProjectName) {
			return {
				success: false,
				message: "Project name is required",
			};
		}

		const projectsDir = await getProjectsDir();
		const namedSaveMode = normalizeNamedProjectSaveMode(mode);
		const activeProjectPath = getRenamableActiveProjectPath();
		const targetProjectPath = await resolveNamedProjectSavePath(
			projectsDir,
			normalizedProjectName,
			activeProjectPath,
			namedSaveMode,
		);
		const [activeResolvedPath, targetResolvedPath] = await Promise.all([
			activeProjectPath ? resolveComparablePath(activeProjectPath) : Promise.resolve(null),
			resolveComparablePath(targetProjectPath),
		]);
		const isSavingToDifferentPath =
			!activeResolvedPath || activeResolvedPath !== targetResolvedPath;
		const preparedProject =
			namedSaveMode === "copy" && isSavingToDifferentPath
				? withNewProjectId(projectData)
				: ensureProjectDataHasProjectId(projectData);

		const overwriteCheck = await ensureNamedProjectSaveDoesNotOverwriteDifferentProject(
			targetProjectPath,
			preparedProject.projectData,
			activeProjectPath,
		);
		if (!overwriteCheck.success) {
			return overwriteCheck;
		}

		await writeProjectFileAtomically(
			targetProjectPath,
			JSON.stringify(preparedProject.projectData, null, 2),
		);
		await saveProjectThumbnail(targetProjectPath, thumbnailDataUrl);
		await rememberRecentProject(targetProjectPath);

		// The renamed file is written above; only now is the old name removed.
		if (namedSaveMode === "rename" && activeProjectPath && isSavingToDifferentPath) {
			await removeRenamedProjectSource(
				activeProjectPath,
				activeResolvedPath,
				targetProjectPath,
			);
		}

		setCurrentProjectPath(targetProjectPath);

		return {
			success: true,
			path: targetProjectPath,
			projectId: preparedProject.projectId,
			message: "Project saved successfully",
		};
	} catch (error) {
		console.error("Failed to save named project file:", error);
		return {
			success: false,
			message: "Failed to save project file",
			error: String(error),
		};
	}
}
