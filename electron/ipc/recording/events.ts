import { BrowserWindow } from "electron";
import * as ipc from "../../ipcCore/typedIpc";

export function emitRecordingInterrupted(reason: string, message: string) {
	BrowserWindow.getAllWindows().forEach((window) => {
		if (!window.isDestroyed()) {
			ipc.send(window.webContents, "recording-interrupted", { reason, message });
		}
	});
}

/**
 * Recordings were added to or removed from the recordings folder outside the Videos library's
 * own actions (the after-recording card). Every window hears it, a hidden Home included, so an
 * open library lists the folder again.
 */
export function emitRecordingLibraryChanged() {
	for (const window of BrowserWindow.getAllWindows()) {
		if (!window.isDestroyed()) ipc.send(window.webContents, "recording-library-changed");
	}
}
