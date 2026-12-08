import { app, BrowserWindow, dialog } from "electron";
import { createEditorWindow } from "./editorWindow";
import { getHudOverlayWindow } from "./hudOverlayState";
import { createHudOverlayWindow } from "./hudOverlayWindow";
import * as ipc from "./ipcCore/typedIpc";
import { createSaveBeforeCloseController } from "./saveBeforeClose";
import { getUpdateToastWindow } from "./updateToastWindow";
import { createSourceSelectorWindow } from "./windows";

// The app's "main" window is the HUD or the editor, whichever is in front.
let mainWindow: BrowserWindow | null = null;
let sourceSelectorWindow: BrowserWindow | null = null;
let editorHasUnsavedChanges = false;
let isForceClosing = false;
let isCreatingMainWindow = false;
let isCreatingEditorWindow = false;

export function getMainWindow(): BrowserWindow | null {
	return mainWindow;
}

export function getSourceSelectorWindow(): BrowserWindow | null {
	return sourceSelectorWindow;
}

export function setEditorHasUnsavedChanges(hasChanges: boolean) {
	editorHasUnsavedChanges = hasChanges;
}

export function hasEditorUnsavedChanges(): boolean {
	return editorHasUnsavedChanges;
}

export function isEditorWindow(window: BrowserWindow) {
	return window.webContents.getURL().includes("windowType=editor");
}

export function getExistingEditorWindow(): BrowserWindow | null {
	return (
		BrowserWindow.getAllWindows().find(
			(window) => !window.isDestroyed() && isEditorWindow(window),
		) ?? null
	);
}

export function restoreWindowSafely(window: BrowserWindow | null) {
	if (!window || window.isDestroyed()) {
		return;
	}

	if (window.isMinimized()) {
		window.restore();
	}

	if (!window.isVisible()) {
		window.show();
	}

	window.moveTop();
	window.focus();
}

/** Makes `window` the main window and brings it forward. */
export function focusEditorWindow(window: BrowserWindow) {
	mainWindow = window;
	restoreWindowSafely(window);
}

function closeEditorWindowBypassingUnsavedPrompt(window: BrowserWindow | null) {
	if (!window || window.isDestroyed()) {
		return;
	}

	if (isEditorWindow(window)) {
		isForceClosing = true;
		editorHasUnsavedChanges = false;
	}
	window.close();
}

/** Shows the HUD, creating it when there is no main window yet. */
export function createWindow() {
	if (!app.isReady()) {
		void app.whenReady().then(() => {
			if (!mainWindow || mainWindow.isDestroyed()) {
				createWindow();
			}
		});
		return;
	}

	if (isCreatingMainWindow) {
		return;
	}

	if (mainWindow && !mainWindow.isDestroyed()) {
		restoreWindowSafely(mainWindow);
		return;
	}

	const existingHudWindow = getHudOverlayWindow();
	if (existingHudWindow) {
		mainWindow = existingHudWindow;
		restoreWindowSafely(existingHudWindow);
		return;
	}

	isCreatingMainWindow = true;
	const createdHudWindow = createHudOverlayWindow();
	mainWindow = createdHudWindow;
	createdHudWindow.once("closed", () => {
		if (mainWindow === createdHudWindow) {
			mainWindow = null;
		}
	});
	isCreatingMainWindow = false;
}

function isLiveWindow(window: BrowserWindow | null | undefined): window is BrowserWindow {
	return Boolean(window && !window.isDestroyed());
}

function bringToFront(window: BrowserWindow) {
	window.show();
	if (window.isMinimized()) window.restore();
	window.moveTop();
	window.focus();
}

/**
 * Brings Framelo forward (dock click, second launch): a visible update toast first, else the
 * main window, else the HUD, creating the HUD when there is none.
 */
export function focusOrCreateMainWindow() {
	if (!app.isReady()) {
		void app.whenReady().then(() => {
			focusOrCreateMainWindow();
		});
		return;
	}

	const updateToast = getUpdateToastWindow();
	if (updateToast?.isVisible()) {
		updateToast.show();
		updateToast.moveTop();
		updateToast.focus();
		return;
	}

	if (!isLiveWindow(mainWindow)) {
		const existingHud = getHudOverlayWindow();
		if (!isLiveWindow(existingHud)) {
			createWindow();
			return;
		}
		mainWindow = existingHud;
	}
	bringToFront(mainWindow);
}

/** The window an update dialog belongs to: the focused one, else the main window or HUD. */
export function getUpdateDialogWindow() {
	const focusedWindow = BrowserWindow.getFocusedWindow();
	if (isLiveWindow(focusedWindow)) {
		return focusedWindow;
	}
	return isLiveWindow(mainWindow) ? mainWindow : getHudOverlayWindow();
}

/** Takes the main-window role off the current window before a new editor opens. */
function releasePreviousMainWindow() {
	const previousWindow = mainWindow;
	if (!previousWindow || previousWindow.isDestroyed()) {
		return;
	}

	if (isEditorWindow(previousWindow)) {
		closeEditorWindowBypassingUnsavedPrompt(previousWindow);
	} else {
		// It's the HUD or another window. Hide it instead of closing so background
		// tasks (like webcam finalizing) can finish in its renderer process.
		previousWindow.hide();
		isForceClosing = false;
	}

	if (mainWindow === previousWindow) {
		mainWindow = null;
	}
}

/** Asks the editor to save before it closes with unsaved changes, offering to discard on failure. */
function guardUnsavedEditorClose(editorWindow: BrowserWindow) {
	let closeSaveRequestId = 0;
	const closeSave = createSaveBeforeCloseController({
		requestSave: () =>
			ipc.send(editorWindow.webContents, "request-save-before-close", ++closeSaveRequestId),
		subscribe: (done) => {
			const saved = (event: Electron.IpcMainEvent, success: unknown, requestId: unknown) => {
				if (event.sender === editorWindow.webContents && requestId === closeSaveRequestId)
					done(success === true);
			};
			return ipc.on("save-before-close-done", saved);
		},
		offerDiscard: async () => {
			const result = await dialog.showMessageBox(editorWindow, {
				type: "warning",
				buttons: ["Discard & Close", "Cancel"],
				defaultId: 1,
				cancelId: 1,
				title: "Project could not be saved",
				message: "Saving failed or did not respond. Discard unsaved changes and close?",
			});
			return result.response === 0;
		},
		close: () => closeEditorWindowBypassingUnsavedPrompt(editorWindow),
		cancel: () => undefined,
	});
	editorWindow.once("closed", closeSave.dispose);
	editorWindow.on("close", (event) => {
		if (isForceClosing || !editorHasUnsavedChanges) {
			return;
		}
		event.preventDefault();
		closeSave.start();
	});
}

/** The editor window being created, if another call is already creating one. */
function getEditorWindowInCreation(): BrowserWindow | null {
	const currentWindow = mainWindow;
	if (currentWindow && !currentWindow.isDestroyed()) {
		return currentWindow;
	}

	const currentEditorWindow = getExistingEditorWindow();
	if (currentEditorWindow) {
		mainWindow = currentEditorWindow;
	}
	return currentEditorWindow;
}

export function openEditorWindow() {
	const existingEditorWindow = getExistingEditorWindow();
	if (existingEditorWindow) {
		focusEditorWindow(existingEditorWindow);
		return existingEditorWindow;
	}

	if (isCreatingEditorWindow) {
		const windowInCreation = getEditorWindowInCreation();
		if (windowInCreation) {
			return windowInCreation;
		}
	}

	isCreatingEditorWindow = true;
	releasePreviousMainWindow();
	const editorWindow = createEditorWindow();
	mainWindow = editorWindow;
	editorHasUnsavedChanges = false;

	editorWindow.on("closed", () => {
		if (mainWindow === editorWindow) {
			mainWindow = null;
		}
		isCreatingEditorWindow = false;
		isForceClosing = false;
		editorHasUnsavedChanges = false;
	});

	guardUnsavedEditorClose(editorWindow);

	return editorWindow;
}

export function openSourceSelectorWindow() {
	sourceSelectorWindow = createSourceSelectorWindow();
	sourceSelectorWindow.on("closed", () => {
		sourceSelectorWindow = null;
	});
	return sourceSelectorWindow;
}
