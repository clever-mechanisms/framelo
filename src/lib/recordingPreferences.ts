import { REMEMBER_LAST_AREA_SETTING } from "../../shared/domain/appShell";
import {
	AFTER_RECORDING_SETTING,
	type AfterRecordingBehaviour,
	parseAfterRecordingBehaviour,
} from "./afterRecording";
import { loadAppSetting, saveAppSetting } from "./appSettings";
import { RECORD_KEYSTROKES_SETTING } from "./keystrokes";

/*
 * Recording defaults edited in Preferences (editor window) and used by the recorder bar
 * (HUD window). Values persist in the main process; a localStorage write tells the other
 * window about a change, because `storage` events reach every other same-origin window.
 */

export const FLOATING_CAMERA_PREVIEW_SETTING = "framelo.recording.floating-camera-preview";
export const AUTO_GENERATE_CAPTIONS_SETTING = "framelo.recording.auto-generate-captions";
const COUNTDOWN_DELAY_BROADCAST = "framelo.recording.countdown-delay";
export const COUNTDOWN_DELAY_OPTIONS = [0, 3, 5, 10] as const;

function broadcast(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify({ value, at: Date.now() }));
	} catch {
		// Other windows pick the value up the next time they load it.
	}
}

function subscribe<T>(
	key: string,
	parse: (value: unknown) => T | null,
	listener: (value: T) => void,
): () => void {
	const onStorage = (event: StorageEvent) => {
		if (event.key !== key || !event.newValue) return;
		try {
			const value = parse((JSON.parse(event.newValue) as { value?: unknown }).value);
			if (value !== null) listener(value);
		} catch {
			// Ignore malformed broadcasts.
		}
	};
	window.addEventListener("storage", onStorage);
	return () => window.removeEventListener("storage", onStorage);
}

const parseBoolean = (value: unknown) => (typeof value === "boolean" ? value : null);
const parseDelay = (value: unknown) =>
	typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

/** Whether the floating camera preview starts on when recording with a camera. Default on. */
export function loadFloatingCameraPreviewPreference(): boolean {
	return loadAppSetting<unknown>(FLOATING_CAMERA_PREVIEW_SETTING) !== false;
}

export function saveFloatingCameraPreviewPreference(enabled: boolean): void {
	saveAppSetting(FLOATING_CAMERA_PREVIEW_SETTING, enabled);
	broadcast(FLOATING_CAMERA_PREVIEW_SETTING, enabled);
}

export function subscribeFloatingCameraPreviewPreference(
	listener: (enabled: boolean) => void,
): () => void {
	return subscribe(FLOATING_CAMERA_PREVIEW_SETTING, parseBoolean, listener);
}

/** Saves the countdown default and tells the other windows about it. */
export async function saveCountdownDelay(delay: number): Promise<boolean> {
	try {
		const result = await window.electronAPI.setCountdownDelay(delay);
		if (!result?.success) return false;
	} catch {
		return false;
	}
	broadcast(COUNTDOWN_DELAY_BROADCAST, delay);
	return true;
}

export function subscribeCountdownDelay(listener: (delay: number) => void): () => void {
	return subscribe(COUNTDOWN_DELAY_BROADCAST, parseDelay, listener);
}

/** Whether new recordings save keystrokes (read by the main process at record start). Default off. */
export function loadRecordKeystrokesPreference(): boolean {
	return loadAppSetting<unknown>(RECORD_KEYSTROKES_SETTING) === true;
}

export function saveRecordKeystrokesPreference(enabled: boolean): boolean {
	return saveAppSetting(RECORD_KEYSTROKES_SETTING, enabled);
}

/** What happens when a recording stops (read by the main process). Default: open the editor. */
export function loadAfterRecordingBehaviour(): AfterRecordingBehaviour {
	return parseAfterRecordingBehaviour(loadAppSetting<unknown>(AFTER_RECORDING_SETTING));
}

export function saveAfterRecordingBehaviour(behaviour: AfterRecordingBehaviour): boolean {
	return saveAppSetting(AFTER_RECORDING_SETTING, behaviour);
}

/** Whether fresh recordings automatically run local speech-to-text when a Whisper model is installed. Default off. */
export function loadAutoGenerateCaptionsPreference(): boolean {
	return loadAppSetting<unknown>(AUTO_GENERATE_CAPTIONS_SETTING) === true;
}

export function saveAutoGenerateCaptionsPreference(enabled: boolean): boolean {
	const saved = saveAppSetting(AUTO_GENERATE_CAPTIONS_SETTING, enabled);
	if (saved) broadcast(AUTO_GENERATE_CAPTIONS_SETTING, enabled);
	return saved;
}

export function subscribeAutoGenerateCaptionsPreference(
	listener: (enabled: boolean) => void,
): () => void {
	return subscribe(AUTO_GENERATE_CAPTIONS_SETTING, parseBoolean, listener);
}

export function loadRememberLastAreaPreference() {
	return loadAppSetting(REMEMBER_LAST_AREA_SETTING) !== false;
}

export function saveRememberLastAreaPreference(enabled: boolean) {
	return saveAppSetting(REMEMBER_LAST_AREA_SETTING, enabled);
}
