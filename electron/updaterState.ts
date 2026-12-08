import type { UpdateToastPayload } from "../shared/ipc/types";

/**
 * Where the update for this session stands. `available`, `downloading` and `ready` always
 * carry the version electron-updater (or the dev preview) reported.
 */
export type UpdaterState =
	| { kind: "idle" }
	| { kind: "available"; version: string }
	| {
			kind: "downloading";
			version: string;
			/** The user closed the progress toast; progress keeps running without it. */
			toastDismissed: boolean;
			/** Install and restart as soon as the download finishes. */
			installWhenDownloaded: boolean;
	  }
	| { kind: "ready"; version: string };

export type UpdateToastSender = (
	channel: "update-toast-state",
	payload: UpdateToastPayload | null,
) => void;

const IDLE: UpdaterState = { kind: "idle" };

let state: UpdaterState = IDLE;
let currentToastPayload: UpdateToastPayload | null = null;
let deferredReminderTimer: NodeJS.Timeout | null = null;

export function getUpdaterState(): UpdaterState {
	return state;
}

export function setUpdaterState(next: UpdaterState) {
	state = next;
}

export function resetUpdaterState() {
	state = IDLE;
}

export function getUpdaterStateVersion(current: UpdaterState = state): string | null {
	return current.kind === "idle" ? null : current.version;
}

export function startUpdateDownload(version: string, installWhenDownloaded: boolean) {
	state = { kind: "downloading", version, toastDismissed: false, installWhenDownloaded };
}

/** Download progress keeps the dismissed/install choices made for the running download. */
export function markUpdateDownloading(version: string) {
	if (state.kind !== "downloading") {
		startUpdateDownload(version, false);
	}
}

/** A failed download falls back to an update the user can retry. */
export function failUpdateDownload() {
	if (state.kind === "downloading") {
		state = { kind: "available", version: state.version };
	}
}

export function isUpdateDownloadToastDismissed() {
	return state.kind === "downloading" && state.toastDismissed;
}

/** Hides the progress toast for the running download and cancels the install-on-finish request. */
export function dismissUpdateDownloadToast() {
	if (state.kind === "downloading") {
		state = { ...state, toastDismissed: true, installWhenDownloaded: false };
	}
}

/** Shows the progress toast again and drops a pending install-on-finish request. */
export function resetUpdateDownloadChoices() {
	if (state.kind === "downloading") {
		state = { ...state, toastDismissed: false, installWhenDownloaded: false };
	}
}

export function getCurrentUpdateToastPayload() {
	return currentToastPayload;
}

export function isPreviewToastVisible() {
	return Boolean(currentToastPayload?.isPreview);
}

/** Records the toast payload and forwards it; returns whether a renderer received it. */
export function emitUpdateToastState(
	sendToRenderer: UpdateToastSender | undefined,
	payload: UpdateToastPayload | null,
) {
	currentToastPayload = payload;
	if (!sendToRenderer) {
		return false;
	}

	sendToRenderer("update-toast-state", payload);
	return true;
}

export function clearVisibleUpdateToast(sendToRenderer?: UpdateToastSender) {
	emitUpdateToastState(sendToRenderer, null);
}

export function scheduleDeferredReminder(callback: () => void, delayMs: number) {
	clearDeferredReminderTimer();
	deferredReminderTimer = setTimeout(callback, delayMs);
}

export function clearDeferredReminderTimer() {
	if (deferredReminderTimer) {
		clearTimeout(deferredReminderTimer);
		deferredReminderTimer = null;
	}
}
