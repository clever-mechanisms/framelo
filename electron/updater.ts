import { app } from "electron";
import { autoUpdater } from "electron-updater";
import {
	clearDevPreviewProgressTimer,
	resetDevPreviewState,
	simulateDevPreviewDownload,
} from "./updaterDevPreview";
import {
	askToInstallDownloadedUpdate,
	confirmAvailableUpdateInstall,
	type GetMainWindow,
	showAutoUpdatesUnavailableDialog,
	showUpdateErrorDialog,
} from "./updaterDialogs";
import {
	applyExperimentalUpdatesPreference,
	canUseAutoUpdates,
	configureUpdateFeed,
	describeAutoUpdatesAvailability,
	getExperimentalUpdatesEnabled,
} from "./updaterFeed";
import { getUpdaterLogPath, writeUpdaterLog } from "./updaterLog";
import {
	clearDeferredReminderTimer,
	clearVisibleUpdateToast,
	dismissUpdateDownloadToast,
	emitUpdateToastState,
	failUpdateDownload,
	getCurrentUpdateToastPayload,
	getUpdaterState,
	getUpdaterStateVersion,
	isPreviewToastVisible,
	isUpdateDownloadToastDismissed,
	markUpdateDownloading,
	resetUpdateDownloadChoices,
	resetUpdaterState,
	scheduleDeferredReminder,
	setUpdaterState,
	startUpdateDownload,
	type UpdateToastSender,
} from "./updaterState";
import {
	createAvailableUpdateToastPayload,
	createDownloadedUpdateToastPayload,
	createDownloadingUpdateToastPayload,
	createUpdateErrorToastPayload,
	getReminderPayload,
	UPDATE_REMINDER_DELAY_MS,
} from "./updateToastPayloads";

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const INITIAL_UPDATE_CHECK_DELAY_MS = 15 * 1000;
const DISMISSED_READY_REMINDER_DELAY_MS = 5 * 60 * 1000;

export type { UpdateToastPayload } from "../shared/ipc/types";
export { previewUpdateToast } from "./updaterDevPreview";
export { getExperimentalUpdatesEnabled, setExperimentalUpdatesEnabled } from "./updaterFeed";
export { getUpdaterLogPath } from "./updaterLog";
export { getCurrentUpdateToastPayload } from "./updaterState";

let updaterInitialized = false;
/** The running electron-updater check, if any; `manual` only shapes the log line. */
let activeUpdateCheck: { manual: boolean } | null = null;
let periodicCheckTimer: NodeJS.Timeout | null = null;
let initialCheckTimer: NodeJS.Timeout | null = null;

export function dismissUpdateToast(
	getMainWindow: GetMainWindow,
	sendToRenderer?: UpdateToastSender,
) {
	if (isPreviewToastVisible()) {
		resetDevPreviewState(sendToRenderer);
		return { success: true };
	}

	if (getUpdaterState().kind === "downloading") {
		dismissUpdateDownloadToast();
		clearVisibleUpdateToast(sendToRenderer);
		return { success: true };
	}

	const phase = getCurrentUpdateToastPayload()?.phase;
	if (phase === "ready") {
		return deferUpdateReminder(
			getMainWindow,
			sendToRenderer,
			DISMISSED_READY_REMINDER_DELAY_MS,
		);
	}

	if (phase === "available" || phase === "error") {
		return deferUpdateReminder(getMainWindow, sendToRenderer, UPDATE_REMINDER_DELAY_MS);
	}

	clearVisibleUpdateToast(sendToRenderer);
	return { success: true };
}

export function installDownloadedUpdateNow(sendToRenderer?: UpdateToastSender) {
	if (isPreviewToastVisible()) {
		resetDevPreviewState(sendToRenderer);
		return;
	}

	clearDeferredReminderTimer();
	resetUpdateDownloadChoices();
	clearVisibleUpdateToast(sendToRenderer);
	writeUpdaterLog("Installing downloaded update.");
	autoUpdater.quitAndInstall();
}

function getDownloadRefusal() {
	const state = getUpdaterState();
	switch (state.kind) {
		case "idle":
			return "No update is ready to download.";
		case "ready":
			return "This update has already been downloaded.";
		case "downloading":
			return "This update is already downloading.";
		default:
			return null;
	}
}

export async function downloadAvailableUpdate(
	sendToRenderer?: UpdateToastSender,
	options?: { installAfterDownload?: boolean },
) {
	if (isPreviewToastVisible()) {
		return simulateDevPreviewDownload(sendToRenderer);
	}

	const refusal = getDownloadRefusal();
	const version = getUpdaterStateVersion();
	if (refusal || !version) {
		return { success: false, message: refusal ?? "No update is ready to download." };
	}

	clearDeferredReminderTimer();
	startUpdateDownload(version, Boolean(options?.installAfterDownload));
	emitUpdateToastState(
		sendToRenderer,
		createDownloadingUpdateToastPayload(version, {
			progressPercent: 0,
			transferredBytes: 0,
		}),
	);
	writeUpdaterLog(`Starting update download for ${version}.`);

	try {
		await autoUpdater.downloadUpdate();
		writeUpdaterLog(`Update download requested for ${version}.`);
		return { success: true };
	} catch (error) {
		failUpdateDownload();
		const currentVersion = getUpdaterStateVersion() ?? version;
		writeUpdaterLog(`Update download failed for ${currentVersion}.`, error);
		emitUpdateToastState(sendToRenderer, createUpdateErrorToastPayload(currentVersion, error));
		return { success: false, message: String(error) };
	}
}

function showDeferredReminder(getMainWindow: GetMainWindow, sendToRenderer?: UpdateToastSender) {
	const nextPayload = getReminderPayload(getUpdaterState());
	if (!nextPayload) {
		return;
	}

	if (sendToRenderer && emitUpdateToastState(sendToRenderer, nextPayload)) {
		return;
	}

	if (nextPayload.phase === "ready") {
		void showDownloadedUpdateDialog(getMainWindow, nextPayload.version);
		return;
	}

	void showAvailableUpdateDialog(getMainWindow, nextPayload.version, sendToRenderer);
}

export function deferUpdateReminder(
	getMainWindow: GetMainWindow,
	sendToRenderer?: UpdateToastSender,
	delayMs = UPDATE_REMINDER_DELAY_MS,
) {
	if (!getReminderPayload(getUpdaterState())) {
		return { success: false, message: "No update reminder is ready yet." };
	}

	clearDeferredReminderTimer();
	clearVisibleUpdateToast(sendToRenderer);
	scheduleDeferredReminder(() => showDeferredReminder(getMainWindow, sendToRenderer), delayMs);

	return { success: true };
}

async function showAvailableUpdateDialog(
	getMainWindow: GetMainWindow,
	version: string,
	sendToRenderer?: UpdateToastSender,
) {
	if (
		await confirmAvailableUpdateInstall(getMainWindow, version, getExperimentalUpdatesEnabled())
	) {
		await downloadAvailableUpdate(sendToRenderer, { installAfterDownload: true });
		return;
	}

	deferUpdateReminder(getMainWindow, sendToRenderer, UPDATE_REMINDER_DELAY_MS);
}

async function showDownloadedUpdateDialog(getMainWindow: GetMainWindow, version: string) {
	const response = await askToInstallDownloadedUpdate(getMainWindow, version);
	if (response === 0) {
		clearDeferredReminderTimer();
		setImmediate(() => {
			installDownloadedUpdateNow();
		});
		return;
	}

	if (response === 1) {
		deferUpdateReminder(getMainWindow, undefined, UPDATE_REMINDER_DELAY_MS);
	}
}

async function reportAutoUpdatesUnavailable(getMainWindow: GetMainWindow, manual: boolean) {
	writeUpdaterLog(
		`Skipped update check because auto-updates are unavailable. ${describeAutoUpdatesAvailability()}`,
	);
	if (manual) {
		await showAutoUpdatesUnavailableDialog(getMainWindow);
	}
}

export async function checkForAppUpdates(
	getMainWindow: GetMainWindow,
	options?: { manual?: boolean },
) {
	if (!canUseAutoUpdates()) {
		await reportAutoUpdatesUnavailable(getMainWindow, Boolean(options?.manual));
		return;
	}

	if (activeUpdateCheck) {
		writeUpdaterLog("Skipped update check because a previous check is still running.");
		return;
	}

	activeUpdateCheck = { manual: Boolean(options?.manual) };
	applyExperimentalUpdatesPreference();
	writeUpdaterLog(`Starting ${activeUpdateCheck.manual ? "manual" : "automatic"} update check.`);

	try {
		await autoUpdater.checkForUpdates();
		writeUpdaterLog("Update check request completed.");
	} catch (error) {
		activeUpdateCheck = null;
		writeUpdaterLog("Update check failed.", error);
		console.error("Auto-update check failed:", error);
	}
}

function handleUpdateAvailable(
	getMainWindow: GetMainWindow,
	sendToRenderer: UpdateToastSender,
	version: string,
) {
	writeUpdaterLog(`Update available: version=${version}`);
	activeUpdateCheck = null;
	setUpdaterState({ kind: "available", version });
	const payload = createAvailableUpdateToastPayload(version);
	if (emitUpdateToastState(sendToRenderer, payload)) {
		return;
	}

	void showAvailableUpdateDialog(getMainWindow, version, sendToRenderer);
}

function handleUpdateNotAvailable(sendToRenderer: UpdateToastSender) {
	writeUpdaterLog("No update available.");
	activeUpdateCheck = null;
	resetUpdaterState();
	clearVisibleUpdateToast(sendToRenderer);
}

function handleDownloadProgress(
	sendToRenderer: UpdateToastSender,
	progress: { percent: number; transferred: number; total: number; bytesPerSecond: number },
) {
	const version = getUpdaterStateVersion();
	if (!version) {
		return;
	}

	markUpdateDownloading(version);
	writeUpdaterLog(`Download progress for ${version}: ${progress.percent.toFixed(1)}%`);
	if (isUpdateDownloadToastDismissed()) {
		return;
	}

	emitUpdateToastState(
		sendToRenderer,
		createDownloadingUpdateToastPayload(version, {
			progressPercent: progress.percent,
			transferredBytes: progress.transferred,
			totalBytes: progress.total,
			bytesPerSecond: progress.bytesPerSecond,
		}),
	);
}

function handleUpdaterError(
	getMainWindow: GetMainWindow,
	sendToRenderer: UpdateToastSender,
	error: Error,
) {
	activeUpdateCheck = null;
	writeUpdaterLog("electron-updater emitted error.", error);
	console.error("Auto-updater error:", error);
	const state = getUpdaterState();
	if (state.kind !== "downloading") {
		return;
	}

	failUpdateDownload();
	const shownInRenderer = emitUpdateToastState(
		sendToRenderer,
		createUpdateErrorToastPayload(state.version, error),
	);
	if (!shownInRenderer) {
		void showUpdateErrorDialog(getMainWindow, state.version, error);
	}
}

function handleUpdateDownloaded(
	getMainWindow: GetMainWindow,
	sendToRenderer: UpdateToastSender,
	version: string,
) {
	writeUpdaterLog(`Update downloaded: version=${version}`);
	activeUpdateCheck = null;
	const state = getUpdaterState();
	const installRequested = state.kind === "downloading" && state.installWhenDownloaded;
	setUpdaterState({ kind: "ready", version });
	clearDeferredReminderTimer();

	if (installRequested && !isPreviewToastVisible()) {
		clearVisibleUpdateToast(sendToRenderer);
		writeUpdaterLog(`Auto-installing downloaded update: version=${version}`);
		setImmediate(() => {
			installDownloadedUpdateNow(sendToRenderer);
		});
		return;
	}

	if (emitUpdateToastState(sendToRenderer, createDownloadedUpdateToastPayload(version))) {
		return;
	}

	void showDownloadedUpdateDialog(getMainWindow, version);
}

function scheduleUpdateChecks(getMainWindow: GetMainWindow) {
	initialCheckTimer = setTimeout(() => {
		initialCheckTimer = null;
		void checkForAppUpdates(getMainWindow);
	}, INITIAL_UPDATE_CHECK_DELAY_MS);
	periodicCheckTimer = setInterval(() => {
		void checkForAppUpdates(getMainWindow);
	}, UPDATE_CHECK_INTERVAL_MS);

	app.on("before-quit", () => {
		clearDeferredReminderTimer();
		clearDevPreviewProgressTimer();
		if (initialCheckTimer) {
			clearTimeout(initialCheckTimer);
			initialCheckTimer = null;
		}
		if (periodicCheckTimer) {
			clearInterval(periodicCheckTimer);
			periodicCheckTimer = null;
		}
	});
}

export function setupAutoUpdates(getMainWindow: GetMainWindow, sendToRenderer: UpdateToastSender) {
	if (updaterInitialized) {
		return;
	}

	if (!canUseAutoUpdates()) {
		return;
	}

	updaterInitialized = true;
	configureUpdateFeed();
	applyExperimentalUpdatesPreference();
	autoUpdater.autoDownload = false;
	autoUpdater.autoInstallOnAppQuit = false;
	writeUpdaterLog(`Updater initialized. logPath=${getUpdaterLogPath()}`);

	autoUpdater.on("checking-for-update", () => {
		writeUpdaterLog("electron-updater emitted checking-for-update.");
	});
	autoUpdater.on("update-available", (info) => {
		handleUpdateAvailable(getMainWindow, sendToRenderer, info.version);
	});
	autoUpdater.on("update-not-available", () => {
		handleUpdateNotAvailable(sendToRenderer);
	});
	autoUpdater.on("download-progress", (progress) => {
		handleDownloadProgress(sendToRenderer, progress);
	});
	autoUpdater.on("error", (error) => {
		handleUpdaterError(getMainWindow, sendToRenderer, error);
	});
	autoUpdater.on("update-downloaded", (info) => {
		handleUpdateDownloaded(getMainWindow, sendToRenderer, info.version);
	});

	scheduleUpdateChecks(getMainWindow);
}
