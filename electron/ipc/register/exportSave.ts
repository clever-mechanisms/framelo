import fs from "node:fs/promises";
import path from "node:path";
import {
	app,
	BrowserWindow,
	clipboard,
	dialog,
	type SaveDialogOptions,
	type WebContents,
} from "electron";
import { benchExportWritablePath } from "../../benchExportLaunch";
import * as ipc from "../../ipcCore/typedIpc";
import { approveUserPath } from "../../ipcCore/utils";
import {
	getInMemoryExportTooLargeMessage,
	isTempPathSafe,
	moveExportedTempFile,
	removeTemporaryExportFile,
} from "../export/exportFiles";
import {
	isOwnedExportPath,
	releaseOwnedExportPath,
	removeEmptyExportSessionDir,
} from "../export/exportStream";
import { copyFileToClipboard } from "../export/fileClipboard";
import { getExportSaveDialogFileType } from "../export/saveDialogFilters";
import { isAllowedLocalReadPath } from "../project/manager";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import {
	type CaptionSidecarPayload,
	parseCaptionSidecarPayload,
	withCaptionSidecarMessage,
	writeCaptionSidecarsBestEffort,
} from "./exportCaptionSidecars";

type FinalizeExportedVideoPayload = {
	tempPath: string;
	fileName: string;
	outputPath?: string | null;
	captionSidecar?: CaptionSidecarPayload;
};

const NOT_AN_EXPORT_TEMP = {
	success: false,
	error: "Temp path is not an app-managed export temp",
} as const;

const OUTPUT_PATH_NOT_ALLOWED_ERROR = "Export output path is not allowed";

/** Only a bench launch names its own output; every other export picks it in the save dialog. */
const OUTPUT_PATH_NOT_ALLOWED = {
	success: false,
	canceled: false,
	message: OUTPUT_PATH_NOT_ALLOWED_ERROR,
	error: OUTPUT_PATH_NOT_ALLOWED_ERROR,
} as const;

const EXPORT_CANCELED = {
	success: false,
	canceled: true,
	message: "Export canceled",
} as const;

/** Asks where to save an export (next to the parent window when there is one); null if canceled. */
async function showExportSaveDialog(sender: WebContents, fileName: string) {
	const parentWindow = BrowserWindow.fromWebContents(sender);
	const saveDialogOptions: SaveDialogOptions = {
		...getExportSaveDialogFileType(fileName),
		defaultPath: path.join(app.getPath("downloads"), fileName),
		properties: ["createDirectory", "showOverwriteConfirmation"],
	};

	const result = parentWindow
		? await dialog.showSaveDialog(parentWindow, saveDialogOptions)
		: await dialog.showSaveDialog(saveDialogOptions);

	return result.canceled || !result.filePath ? null : result.filePath;
}

/** Writes the caption sidecars next to a saved export and approves its path for reading. */
async function completeSavedExport(
	savedPath: string,
	sidecarPayload: ReturnType<typeof parseCaptionSidecarPayload>,
) {
	const captionSidecarResult = await writeCaptionSidecarsBestEffort(savedPath, sidecarPayload);
	approveUserPath(savedPath);
	return withCaptionSidecarMessage("Video exported successfully", captionSidecarResult);
}

async function saveExportedVideo(
	sender: WebContents,
	videoData: ArrayBuffer,
	fileName: string,
	captionSidecar?: CaptionSidecarPayload,
) {
	try {
		const sidecarPayload = parseCaptionSidecarPayload(captionSidecar);
		const sizeError = getInMemoryExportTooLargeMessage(videoData.byteLength);
		if (sizeError) {
			return {
				success: false,
				message: sizeError,
				error: sizeError,
			};
		}

		const filePath = await showExportSaveDialog(sender, fileName);
		if (!filePath) {
			return EXPORT_CANCELED;
		}

		await fs.writeFile(filePath, Buffer.from(videoData));
		return {
			success: true,
			path: filePath,
			message: await completeSavedExport(filePath, sidecarPayload),
		};
	} catch (error) {
		console.error("Failed to save exported video:", error);
		return {
			success: false,
			message: "Failed to save exported video",
			error: String(error),
		};
	}
}

async function writeExportedVideoToPath(
	videoData: ArrayBuffer,
	outputPath: unknown,
	captionSidecar?: CaptionSidecarPayload,
) {
	const resolvedPath = benchExportWritablePath(outputPath);
	if (!resolvedPath) {
		return OUTPUT_PATH_NOT_ALLOWED;
	}
	try {
		const sidecarPayload = parseCaptionSidecarPayload(captionSidecar);
		const sizeError = getInMemoryExportTooLargeMessage(videoData.byteLength);
		if (sizeError) {
			return {
				success: false,
				message: sizeError,
				canceled: false,
				error: sizeError,
			};
		}

		await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
		await fs.writeFile(resolvedPath, Buffer.from(videoData));
		return {
			success: true,
			path: resolvedPath,
			message: await completeSavedExport(resolvedPath, sidecarPayload),
			canceled: false,
		};
	} catch (error) {
		console.error("Failed to write exported video to path:", error);
		return {
			success: false,
			message: "Failed to write exported video",
			canceled: false,
			error: String(error),
		};
	}
}

/** Moves a finished export temp to where the user saves it. */
async function moveExportToDestination(
	sender: WebContents,
	tempPath: string,
	payload: FinalizeExportedVideoPayload,
) {
	const sidecarPayload = parseCaptionSidecarPayload(payload.captionSidecar);
	const destinationPath = payload.outputPath
		? benchExportWritablePath(payload.outputPath)
		: await showExportSaveDialog(sender, payload.fileName);
	if (!destinationPath) {
		if (payload.outputPath) return OUTPUT_PATH_NOT_ALLOWED;
		// Leave the temp file in place so the renderer can offer "Save Again"
		// without re-rendering. The renderer owns cleanup on discard.
		return EXPORT_CANCELED;
	}

	await moveExportedTempFile(tempPath, destinationPath);
	releaseOwnedExportPath(tempPath);
	await removeEmptyExportSessionDir(tempPath);
	return {
		success: true,
		path: destinationPath,
		canceled: false,
		message: await completeSavedExport(destinationPath, sidecarPayload),
	};
}

async function finalizeExportedVideo(sender: WebContents, payload: FinalizeExportedVideoPayload) {
	const tempPath = payload?.tempPath;
	const fileName = payload?.fileName;
	if (typeof tempPath !== "string" || typeof fileName !== "string") {
		return { success: false, error: "Invalid finalize-exported-video payload" };
	}

	if (!isTempPathSafe(tempPath) || !isOwnedExportPath(tempPath)) {
		return NOT_AN_EXPORT_TEMP;
	}

	try {
		await fs.access(tempPath);
	} catch {
		return {
			success: false,
			error: `Exported video temp file is missing: ${tempPath}`,
		};
	}

	try {
		return await moveExportToDestination(sender, tempPath, payload);
	} catch (error) {
		console.error("Failed to finalize exported video:", error);
		return {
			success: false,
			canceled: false,
			message: "Failed to save exported video",
			error: String(error),
		};
	}
}

async function copyExportToClipboard(filePath: unknown) {
	if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
		return { success: false, error: "Invalid file path" };
	}
	// Only exports and other files the app already trusts can be placed on the clipboard.
	const resolvedPath = path.resolve(filePath);
	if (!isAllowedLocalReadPath(resolvedPath)) {
		return { success: false, error: "File is not an app-managed export" };
	}
	try {
		// A recording on the clipboard should carry its finished audio mix.
		await backgroundAudioMixer.finish(resolvedPath);
		const stats = await fs.stat(resolvedPath);
		if (!stats.isFile()) return { success: false, error: "Not a file" };
		return copyFileToClipboard(resolvedPath, clipboard);
	} catch (error) {
		return { success: false, error: String(error) };
	}
}

async function discardExportedTemp(tempPath: string) {
	if (typeof tempPath !== "string" || tempPath.length === 0) {
		return { success: false, error: "Invalid temp path" };
	}
	if (!isTempPathSafe(tempPath) || !isOwnedExportPath(tempPath)) {
		return NOT_AN_EXPORT_TEMP;
	}
	try {
		await removeTemporaryExportFile(tempPath);
		releaseOwnedExportPath(tempPath);
		await removeEmptyExportSessionDir(tempPath);
		return { success: true };
	} catch (error) {
		return { success: false, error: String(error) };
	}
}

/** Where finished exports go: save dialogs, explicit paths, the clipboard, or discarded. */
export function registerExportSaveHandlers() {
	ipc.handle(
		"save-exported-video",
		(event, videoData: ArrayBuffer, fileName: string, captionSidecar?: CaptionSidecarPayload) =>
			saveExportedVideo(event.sender, videoData, fileName, captionSidecar),
	);
	ipc.handle(
		"write-exported-video-to-path",
		(
			_event,
			videoData: ArrayBuffer,
			outputPath: string,
			captionSidecar?: CaptionSidecarPayload,
		) => writeExportedVideoToPath(videoData, outputPath, captionSidecar),
	);
	ipc.handle("finalize-exported-video", (event, payload: FinalizeExportedVideoPayload) =>
		finalizeExportedVideo(event.sender, payload),
	);
	ipc.handle("copy-file-to-clipboard", (_event, filePath: unknown) =>
		copyExportToClipboard(filePath),
	);
	ipc.handle("discard-exported-temp", (_event, tempPath: string) =>
		discardExportedTemp(tempPath),
	);
}
