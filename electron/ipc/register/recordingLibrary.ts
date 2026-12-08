import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { dialog, shell } from "electron";
import { getKeystrokesPathForVideo } from "../../../src/lib/keystrokes";
import { RECORDINGS_DIR } from "../../appPaths";
import { ipcState, setCurrentRecordingSession, setCurrentVideoPath } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import {
	getRecordingsDir,
	getTelemetryPathForVideo,
	isAutoRecordingPath,
} from "../../ipcCore/utils";
import { isPathInsideDirectory, persistRecordingsDirectorySetting } from "../project/manager";
import { getRecordingSessionManifestPath } from "../project/session";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import { listRecordings, setRecordingsRemoved } from "../recording/library";
import { getRecordingThumbnail } from "../recording/thumbnail";

/** The Videos library: listing, thumbnails, removal and deletion of recordings. */
export function registerRecordingLibraryHandlers() {
	ipc.handle("get-recording-thumbnail", async (_, file: string) => {
		try {
			return { success: true as const, value: await getRecordingThumbnail(file) };
		} catch (error) {
			return { success: false as const, error: String(error) };
		}
	});
	ipc.handle("list-recordings", async (_, includeSources?: boolean) => {
		try {
			return { success: true as const, value: await listRecordings(includeSources === true) };
		} catch (error) {
			return { success: false as const, error: String(error) };
		}
	});
	ipc.handle("set-recordings-removed", async (_, paths: string[], removed: boolean) => {
		try {
			if (removed === true && Array.isArray(paths)) {
				// The removal moves the files away: let a pending audio mix land first.
				await Promise.all(
					paths
						.filter((recording) => typeof recording === "string")
						.map((recording) => backgroundAudioMixer.finish(recording)),
				);
			}
			await setRecordingsRemoved(paths, removed);
			return { success: true as const, value: null };
		} catch (error) {
			return { success: false as const, error: String(error) };
		}
	});
	ipc.handle("delete-recording-file", async (_, filePath: string) => {
		try {
			if (!filePath) {
				return { success: false, error: "Only auto-generated recordings can be deleted" };
			}
			const resolvedPath = await fs.realpath(filePath).catch(() => path.resolve(filePath));
			const recordingsDirRaw = await getRecordingsDir();
			const recordingsDir = await fs
				.realpath(recordingsDirRaw)
				.catch(() => path.resolve(recordingsDirRaw));
			if (
				!isPathInsideDirectory(resolvedPath, recordingsDir) ||
				!isAutoRecordingPath(resolvedPath)
			) {
				return { success: false, error: "Only auto-generated recordings can be deleted" };
			}
			// A pending audio mix must not bring the deleted video back.
			await backgroundAudioMixer.discard(resolvedPath);
			await fs.unlink(resolvedPath);
			// Also delete the cursor telemetry sidecar if it exists
			const telemetryPath = getTelemetryPathForVideo(resolvedPath);
			await fs.unlink(telemetryPath).catch(() => undefined);
			await fs.unlink(getKeystrokesPathForVideo(resolvedPath)).catch(() => undefined);
			await fs.unlink(getRecordingSessionManifestPath(resolvedPath)).catch(() => undefined);
			const currentResolved = ipcState.currentVideoPath
				? await fs
						.realpath(ipcState.currentVideoPath)
						.catch(() => ipcState.currentVideoPath)
				: null;
			if (currentResolved === resolvedPath) {
				setCurrentVideoPath(null);
				setCurrentRecordingSession(null);
			}
			return { success: true };
		} catch (error) {
			return { success: false, error: String(error) };
		}
	});
}

/** The recordings folder: revealing files in it, opening it and choosing where it lives. */
export function registerRecordingsFolderHandlers() {
	ipc.handle("reveal-in-folder", async (_, filePath: string) => {
		// A just-stopped recording is revealed once its audio mix is done (and in place,
		// unless the editor is still showing it).
		await backgroundAudioMixer.finish(filePath).catch(() => null);
		try {
			// shell.showItemInFolder doesn't return a value, it throws on error
			shell.showItemInFolder(filePath);
			return { success: true };
		} catch (error) {
			console.error(`Error revealing item in folder: ${filePath}`, error);
			// Fallback to open the directory if revealing the item fails
			// This might happen if the file was moved or deleted after export,
			// or if the path is somehow invalid for showItemInFolder
			try {
				const openPathResult = await shell.openPath(path.dirname(filePath));
				if (openPathResult) {
					// openPath returned an error message
					return { success: false, error: openPathResult };
				}
				return { success: true, message: "Could not reveal item, but opened directory." };
			} catch (openError) {
				console.error(`Error opening directory: ${path.dirname(filePath)}`, openError);
				return { success: false, error: String(error) };
			}
		}
	});

	ipc.handle("open-recordings-folder", async () => {
		try {
			const recordingsDir = await getRecordingsDir();
			const openPathResult = await shell.openPath(recordingsDir);
			if (openPathResult) {
				return {
					success: false,
					error: openPathResult,
					message: "Failed to open recordings folder.",
				};
			}

			return { success: true };
		} catch (error) {
			console.error("Failed to open recordings folder:", error);
			return {
				success: false,
				error: String(error),
				message: "Failed to open recordings folder.",
			};
		}
	});

	ipc.handle("get-recordings-directory", async () => {
		try {
			const recordingsDir = await getRecordingsDir();
			return {
				success: true,
				path: recordingsDir,
				isDefault: recordingsDir === RECORDINGS_DIR,
			};
		} catch (error) {
			return {
				success: false,
				path: RECORDINGS_DIR,
				isDefault: true,
				error: String(error),
			};
		}
	});

	ipc.handle("choose-recordings-directory", async () => {
		try {
			const current = await getRecordingsDir();
			const result = await dialog.showOpenDialog({
				title: "Choose recordings folder",
				defaultPath: current,
				properties: ["openDirectory", "createDirectory", "promptToCreate"],
			});

			if (result.canceled || result.filePaths.length === 0) {
				return { success: false, canceled: true, path: current };
			}

			const selectedPath = path.resolve(result.filePaths[0]);
			await fs.mkdir(selectedPath, { recursive: true });
			await fs.access(selectedPath, fsConstants.W_OK);
			await persistRecordingsDirectorySetting(selectedPath);

			return {
				success: true,
				path: selectedPath,
				isDefault: selectedPath === RECORDINGS_DIR,
			};
		} catch (error) {
			return {
				success: false,
				error: String(error),
				message: "Failed to set recordings folder",
			};
		}
	});
}
