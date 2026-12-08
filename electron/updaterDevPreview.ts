/**
 * Development preview of the update toast (FRAMELO_DEV_PREVIEW_UPDATE=1, or the
 * `preview-update-toast` IPC). It walks the toast through a fake download of version
 * 9.9.9 and never touches electron-updater.
 */
import { EXPERIMENTAL_UPDATE_DESCRIPTION } from "./updateChannel";
import {
	clearDeferredReminderTimer,
	clearVisibleUpdateToast,
	emitUpdateToastState,
	isUpdateDownloadToastDismissed,
	resetUpdaterState,
	setUpdaterState,
	startUpdateDownload,
	type UpdateToastSender,
} from "./updaterState";
import {
	createDownloadedUpdateToastPayload,
	createDownloadingUpdateToastPayload,
	ONE_MEGABYTE,
	UPDATE_REMINDER_DELAY_MS,
} from "./updateToastPayloads";

const DEV_UPDATE_PREVIEW_VERSION = "9.9.9";
const DEV_UPDATE_PREVIEW_IS_EXPERIMENTAL =
	process.env.FRAMELO_DEV_PREVIEW_EXPERIMENTAL_UPDATE === "1";
const DEV_UPDATE_PREVIEW_PROGRESS_STEP_MS = 300;
const DEV_UPDATE_PREVIEW_PROGRESS_INCREMENT = 20;
const DEV_UPDATE_PREVIEW_SIZE_BYTES = 20 * ONE_MEGABYTE;

let devPreviewProgressTimer: NodeJS.Timeout | null = null;

export function clearDevPreviewProgressTimer() {
	if (devPreviewProgressTimer) {
		clearInterval(devPreviewProgressTimer);
		devPreviewProgressTimer = null;
	}
}

export function resetDevPreviewState(sendToRenderer?: UpdateToastSender) {
	clearDevPreviewProgressTimer();
	resetUpdaterState();
	clearVisibleUpdateToast(sendToRenderer);
}

function emitDevPreviewProgress(sendToRenderer: UpdateToastSender | undefined, percent: number) {
	emitUpdateToastState(sendToRenderer, {
		...createDownloadingUpdateToastPayload(DEV_UPDATE_PREVIEW_VERSION, {
			progressPercent: percent,
			transferredBytes: (percent / 100) * DEV_UPDATE_PREVIEW_SIZE_BYTES,
			totalBytes: DEV_UPDATE_PREVIEW_SIZE_BYTES,
			bytesPerSecond: 5 * ONE_MEGABYTE,
		}),
		isPreview: true,
	});
}

function finishDevPreviewDownload(sendToRenderer: UpdateToastSender | undefined) {
	clearDevPreviewProgressTimer();
	setUpdaterState({ kind: "ready", version: DEV_UPDATE_PREVIEW_VERSION });
	emitUpdateToastState(sendToRenderer, {
		...createDownloadedUpdateToastPayload(DEV_UPDATE_PREVIEW_VERSION),
		isPreview: true,
		detail: "Development preview: the update is ready to install. No real update will be installed.",
	});
}

export function simulateDevPreviewDownload(sendToRenderer?: UpdateToastSender) {
	startUpdateDownload(DEV_UPDATE_PREVIEW_VERSION, false);
	clearDeferredReminderTimer();
	clearDevPreviewProgressTimer();

	let progressPercent = 0;
	emitDevPreviewProgress(sendToRenderer, progressPercent);

	devPreviewProgressTimer = setInterval(() => {
		progressPercent = Math.min(100, progressPercent + DEV_UPDATE_PREVIEW_PROGRESS_INCREMENT);

		if (progressPercent >= 100) {
			finishDevPreviewDownload(sendToRenderer);
			return;
		}

		if (isUpdateDownloadToastDismissed()) {
			return;
		}

		emitDevPreviewProgress(sendToRenderer, progressPercent);
	}, DEV_UPDATE_PREVIEW_PROGRESS_STEP_MS);

	return { success: true };
}

export function previewUpdateToast(sendToRenderer: UpdateToastSender) {
	clearDeferredReminderTimer();
	clearDevPreviewProgressTimer();
	setUpdaterState({ kind: "available", version: DEV_UPDATE_PREVIEW_VERSION });
	return emitUpdateToastState(sendToRenderer, {
		version: DEV_UPDATE_PREVIEW_VERSION,
		phase: "available",
		detail: DEV_UPDATE_PREVIEW_IS_EXPERIMENTAL
			? EXPERIMENTAL_UPDATE_DESCRIPTION
			: "This is a development preview of the in-app update toast.",
		delayMs: UPDATE_REMINDER_DELAY_MS,
		isPreview: true,
		isExperimental: DEV_UPDATE_PREVIEW_IS_EXPERIMENTAL,
	});
}
