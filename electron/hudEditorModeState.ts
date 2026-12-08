import type { BrowserWindow } from "electron";
import { isHudInEditorMode } from "./hudEditorMode";
import { hudOverlay } from "./hudOverlayState";
import * as ipc from "./ipcCore/typedIpc";

const editorWindows = new Set<BrowserWindow>();
let recordingPreparationActive = false;

/** Every editor window, from the moment it is created until it is closed. */
export function getOpenEditorWindows() {
	return [...editorWindows].filter((window) => !window.isDestroyed());
}

export function getHudEditorMode() {
	return isHudInEditorMode(
		editorWindows.size,
		recordingPreparationActive,
		hudOverlay.recordingActive,
	);
}

export function notifyHudEditorMode() {
	const hud = hudOverlay.window;
	if (hud && !hud.webContents.isDestroyed()) {
		ipc.send(hud.webContents, "editor-mode-changed", getHudEditorMode());
	}
}

export function setHudRecordingPreparationActive(active: boolean) {
	recordingPreparationActive = active;
	notifyHudEditorMode();
}

/** Forgets a recording preparation when the HUD that started it closes. */
export function resetHudRecordingPreparation() {
	recordingPreparationActive = false;
}

/** Counts `win` as an open editor until it closes. */
export function trackEditorWindow(win: BrowserWindow) {
	recordingPreparationActive = false;
	editorWindows.add(win);
	notifyHudEditorMode();
	win.once("closed", () => {
		editorWindows.delete(win);
		notifyHudEditorMode();
	});
}
