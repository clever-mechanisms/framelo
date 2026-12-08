/** Native message boxes the updater falls back to when no update toast window can show it. */
import {
	type BrowserWindow,
	dialog,
	type MessageBoxOptions,
	type MessageBoxReturnValue,
} from "electron";
import { EXPERIMENTAL_UPDATE_DESCRIPTION } from "./updateChannel";
import { getAutoUpdatesUnavailableDetail } from "./updaterFeed";

export type GetMainWindow = () => BrowserWindow | null;

const INSTALL_BUTTONS: Pick<MessageBoxOptions, "buttons" | "defaultId" | "cancelId" | "noLink"> = {
	buttons: ["Install & Restart", "Later"],
	defaultId: 0,
	cancelId: 1,
	noLink: true,
};

function showMessageBox(
	getMainWindow: GetMainWindow,
	options: MessageBoxOptions,
): Promise<MessageBoxReturnValue> {
	const window = getMainWindow();
	return window && !window.isDestroyed()
		? dialog.showMessageBox(window, options)
		: dialog.showMessageBox(options);
}

/** Resolves true when the user picks Install & Restart for an update that is not downloaded yet. */
export async function confirmAvailableUpdateInstall(
	getMainWindow: GetMainWindow,
	version: string,
	isExperimental: boolean,
) {
	const result = await showMessageBox(getMainWindow, {
		type: "info",
		title: isExperimental ? "Experimental Update Available" : "Update Available",
		message: `Framelo ${version} is available${isExperimental ? " on the experimental channel" : ""}.`,
		detail: isExperimental
			? EXPERIMENTAL_UPDATE_DESCRIPTION
			: "Install and restart now, or remind me later.",
		...INSTALL_BUTTONS,
	});
	return result.response === 0;
}

/** The button picked on the "Update Ready" box: 0 installs, 1 is Later. */
export async function askToInstallDownloadedUpdate(getMainWindow: GetMainWindow, version: string) {
	const result = await showMessageBox(getMainWindow, {
		type: "info",
		title: "Update Ready",
		message: `Framelo ${version} has been downloaded.`,
		detail: "Install and restart now, or remind me later.",
		...INSTALL_BUTTONS,
	});
	return result.response;
}

export async function showUpdateErrorDialog(
	getMainWindow: GetMainWindow,
	version: string,
	error: unknown,
) {
	await showMessageBox(getMainWindow, {
		type: "error",
		title: "Update Failed",
		message: `Framelo ${version} could not be downloaded.`,
		detail: String(error),
		buttons: ["OK"],
		defaultId: 0,
		noLink: true,
	});
}

export async function showAutoUpdatesUnavailableDialog(getMainWindow: GetMainWindow) {
	await showMessageBox(getMainWindow, {
		type: "info",
		title: "Updates Not Enabled",
		message: "Auto-updates are only available in packaged releases.",
		detail: getAutoUpdatesUnavailableDetail(),
	});
}
