import { app, BrowserWindow, Menu } from "electron";
import * as ipc from "./ipcCore/typedIpc";
import {
	getMainWindow,
	getUpdateDialogWindow,
	isEditorWindow,
	openEditorWindow,
} from "./mainWindows";
import { checkForAppUpdates } from "./updater";

type EditorMenuChannel =
	| "menu-load-project"
	| "menu-save-project"
	| "menu-save-project-as"
	| "menu-open-preferences";

/** Sends a menu command to the focused editor, opening the editor first when none is in front. */
function sendEditorMenuAction(channel: EditorMenuChannel) {
	let targetWindow = BrowserWindow.getFocusedWindow() ?? getMainWindow();

	if (!targetWindow || targetWindow.isDestroyed() || !isEditorWindow(targetWindow)) {
		openEditorWindow();
		targetWindow = getMainWindow();
		if (!targetWindow || targetWindow.isDestroyed()) return;

		const send = () => {
			if (!targetWindow || targetWindow.isDestroyed()) return;
			ipc.send(targetWindow.webContents, channel);
		};
		if (targetWindow.webContents.isLoadingMainFrame())
			targetWindow.webContents.once("did-finish-load", send);
		else send();
		return;
	}

	ipc.send(targetWindow.webContents, channel);
}

function buildAppMenu(): Electron.MenuItemConstructorOptions {
	return {
		label: app.name,
		submenu: [
			{ role: "about" },
			{ type: "separator" },
			{
				label: "Preferences…",
				accelerator: "CmdOrCtrl+,",
				click: () => sendEditorMenuAction("menu-open-preferences"),
			},
			{ type: "separator" },
			{ role: "services" },
			{ type: "separator" },
			{ role: "hide" },
			{ role: "hideOthers" },
			{ role: "unhide" },
			{ type: "separator" },
			{ role: "quit" },
		],
	};
}

const FILE_MENU: Electron.MenuItemConstructorOptions = {
	label: "File",
	submenu: [
		{
			label: "Open Projects…",
			accelerator: "CmdOrCtrl+O",
			click: () => sendEditorMenuAction("menu-load-project"),
		},
		{
			label: "Save Project…",
			accelerator: "CmdOrCtrl+S",
			click: () => sendEditorMenuAction("menu-save-project"),
		},
		{
			label: "Save Project As…",
			accelerator: "CmdOrCtrl+Shift+S",
			click: () => sendEditorMenuAction("menu-save-project-as"),
		},
	],
};

const EDIT_MENU: Electron.MenuItemConstructorOptions = {
	label: "Edit",
	submenu: [
		{ role: "undo" },
		{ role: "redo" },
		{ type: "separator" },
		{ role: "cut" },
		{ role: "copy" },
		{ role: "paste" },
		{ role: "selectAll" },
	],
};

const VIEW_MENU: Electron.MenuItemConstructorOptions = {
	label: "View",
	submenu: [
		{ role: "reload" },
		{ role: "forceReload" },
		{ role: "toggleDevTools" },
		{ type: "separator" },
		{ role: "resetZoom" },
		{ role: "zoomIn" },
		{ role: "zoomOut" },
		{ type: "separator" },
		{ role: "togglefullscreen" },
	],
};

const WINDOW_MENU: Electron.MenuItemConstructorOptions = {
	label: "Window",
	submenu: [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }],
};

const HELP_MENU: Electron.MenuItemConstructorOptions = {
	label: "Help",
	submenu: [
		{
			label: "Check for Updates…",
			click: () => {
				void checkForAppUpdates(getUpdateDialogWindow, { manual: true });
			},
		},
	],
};

export function setupApplicationMenu() {
	const menu = Menu.buildFromTemplate([
		buildAppMenu(),
		FILE_MENU,
		EDIT_MENU,
		VIEW_MENU,
		WINDOW_MENU,
		HELP_MENU,
	]);
	Menu.setApplicationMenu(menu);
}
