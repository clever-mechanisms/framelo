import { restoreHudAfterUpdateToast } from "../../hudOverlayWindow";
import * as ipc from "../../ipcCore/typedIpc";
import { getUpdateDialogWindow } from "../../mainWindows";
import {
	checkForAppUpdates,
	deferUpdateReminder,
	dismissUpdateToast,
	downloadAvailableUpdate,
	getCurrentUpdateToastPayload,
	getExperimentalUpdatesEnabled,
	getUpdaterLogPath,
	installDownloadedUpdateNow,
	previewUpdateToast,
	setExperimentalUpdatesEnabled,
	type UpdateToastPayload,
} from "../../updater";
import {
	getUpdateToastWindow,
	hideUpdateToastWindow,
	showUpdateToastWindow,
} from "../../updateToastWindow";

/** Shows `payload` in the update toast, or hides the toast for `null`. */
export function sendUpdateToastToWindows(
	channel: "update-toast-state",
	payload: UpdateToastPayload | null,
) {
	if (!payload) {
		const existingWindow = getUpdateToastWindow();
		if (existingWindow) {
			ipc.send(existingWindow.webContents, channel, null);
		}
		hideUpdateToastWindow(restoreHudAfterUpdateToast);
		return;
	}

	const toastWindow = showUpdateToastWindow(restoreHudAfterUpdateToast);
	const sendPayload = () => {
		ipc.send(toastWindow.webContents, channel, payload);
		showUpdateToastWindow(restoreHudAfterUpdateToast);
	};

	if (toastWindow.webContents.isLoadingMainFrame()) {
		toastWindow.webContents.once("did-finish-load", sendPayload);
	} else {
		sendPayload();
	}
}

async function setExperimentalUpdates(enabled: unknown) {
	if (typeof enabled !== "boolean") {
		return { success: false, enabled: getExperimentalUpdatesEnabled() };
	}

	try {
		const savedValue = setExperimentalUpdatesEnabled(enabled);
		await checkForAppUpdates(getUpdateDialogWindow);
		return { success: true, enabled: savedValue };
	} catch (error) {
		console.error("Failed to update experimental updates preference:", error);
		return {
			success: false,
			enabled: getExperimentalUpdatesEnabled(),
			error: String(error),
		};
	}
}

export function registerUpdateHandlers() {
	ipc.handle("install-downloaded-update", () => {
		installDownloadedUpdateNow(sendUpdateToastToWindows);
		return { success: true };
	});

	ipc.handle("download-available-update", (_event, installAfterDownload?: boolean) => {
		return downloadAvailableUpdate(sendUpdateToastToWindows, {
			installAfterDownload: Boolean(installAfterDownload),
		});
	});

	ipc.handle("defer-downloaded-update", (_event, delayMs?: number) => {
		return deferUpdateReminder(getUpdateDialogWindow, sendUpdateToastToWindows, delayMs);
	});

	ipc.handle("dismiss-update-toast", () => {
		return dismissUpdateToast(getUpdateDialogWindow, sendUpdateToastToWindows);
	});

	ipc.handle("get-current-update-toast-payload", () => {
		return getCurrentUpdateToastPayload();
	});

	ipc.handle("get-experimental-updates-enabled", () => {
		return getExperimentalUpdatesEnabled();
	});

	ipc.handle("set-experimental-updates-enabled", (_event, enabled: unknown) =>
		setExperimentalUpdates(enabled),
	);

	ipc.handle("preview-update-toast", () => {
		return { success: previewUpdateToast(sendUpdateToastToWindows) };
	});

	ipc.handle("check-for-app-updates", async () => {
		await checkForAppUpdates(getUpdateDialogWindow, { manual: true });
		return { success: true, logPath: getUpdaterLogPath() };
	});
}
