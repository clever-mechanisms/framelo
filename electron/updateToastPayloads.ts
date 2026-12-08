import type { UpdateToastPayload } from "../shared/ipc/types";
import { EXPERIMENTAL_UPDATE_DESCRIPTION } from "./updateChannel";
import { getExperimentalUpdatesEnabled } from "./updaterFeed";
import { getCurrentUpdateToastPayload, type UpdaterState } from "./updaterState";

export const UPDATE_REMINDER_DELAY_MS = 3 * 60 * 60 * 1000;
export const ONE_MEGABYTE = 1024 * 1024;

export interface DownloadProgressSnapshot {
	progressPercent?: number;
	transferredBytes?: number;
	totalBytes?: number;
	bytesPerSecond?: number;
}

function getCurrentToastExperimentalFlag() {
	return getCurrentUpdateToastPayload()?.isExperimental ?? getExperimentalUpdatesEnabled();
}

export function createAvailableUpdateToastPayload(
	version: string,
	isExperimental = getExperimentalUpdatesEnabled(),
): UpdateToastPayload {
	return {
		version,
		phase: "available",
		detail: isExperimental
			? EXPERIMENTAL_UPDATE_DESCRIPTION
			: "Install the latest version now, or remind yourself to come back to it later.",
		delayMs: UPDATE_REMINDER_DELAY_MS,
		isExperimental,
		primaryAction: "install-and-restart",
	};
}

function getDownloadingUpdateDetail(progressPercent: number, remainingMb: number | null): string {
	if (progressPercent >= 100) {
		return "Finishing the update download. Framelo will restart as soon as the installer is ready.";
	}
	if (remainingMb === null) {
		return "Downloading the update now. Framelo will restart when it finishes.";
	}
	return `${remainingMb.toFixed(1)} MB left before Framelo restarts.`;
}

function finiteNonNegative(value: number | undefined) {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : undefined;
}

export function createDownloadingUpdateToastPayload(
	version: string,
	progress: DownloadProgressSnapshot = {},
	isExperimental = getCurrentToastExperimentalFlag(),
): UpdateToastPayload {
	const normalizedProgress = Math.max(
		0,
		Math.min(100, Math.round(progress.progressPercent ?? 0)),
	);
	const transferredBytes = finiteNonNegative(progress.transferredBytes);
	const totalBytes = finiteNonNegative(progress.totalBytes);
	const remainingBytes =
		totalBytes !== undefined && transferredBytes !== undefined
			? Math.max(totalBytes - transferredBytes, 0)
			: undefined;
	const bytesPerSecond = finiteNonNegative(progress.bytesPerSecond);
	const remainingMb = remainingBytes === undefined ? null : remainingBytes / ONE_MEGABYTE;
	return {
		version,
		phase: "downloading",
		detail: getDownloadingUpdateDetail(normalizedProgress, remainingMb),
		delayMs: UPDATE_REMINDER_DELAY_MS,
		isExperimental,
		progressPercent: normalizedProgress,
		transferredBytes,
		totalBytes,
		remainingBytes,
		bytesPerSecond,
		primaryAction: "install-and-restart",
	};
}

export function createDownloadedUpdateToastPayload(
	version: string,
	isExperimental = getCurrentToastExperimentalFlag(),
): UpdateToastPayload {
	return {
		version,
		phase: "ready",
		detail: "The update is ready. Install and restart now, or remind yourself later.",
		delayMs: UPDATE_REMINDER_DELAY_MS,
		isExperimental,
		primaryAction: "install-and-restart",
	};
}

export function createUpdateErrorToastPayload(
	version: string,
	error: unknown,
	isExperimental = getCurrentToastExperimentalFlag(),
): UpdateToastPayload {
	return {
		version,
		phase: "error",
		detail: `The update could not be downloaded. ${String(error)}`,
		delayMs: UPDATE_REMINDER_DELAY_MS,
		isExperimental,
		primaryAction: "install-and-restart",
	};
}

/** The toast a deferred reminder brings back; none while a download is running. */
export function getReminderPayload(state: UpdaterState): UpdateToastPayload | null {
	if (state.kind === "ready") {
		return createDownloadedUpdateToastPayload(state.version);
	}

	if (state.kind === "available") {
		return createAvailableUpdateToastPayload(state.version);
	}

	return null;
}
