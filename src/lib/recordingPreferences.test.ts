import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RECORD_KEYSTROKES_SETTING } from "./keystrokes";
import { isPreferencesShortcut, takePreferencesRequest } from "./preferencesRequest";
import {
	AUTO_GENERATE_CAPTIONS_SETTING,
	FLOATING_CAMERA_PREVIEW_SETTING,
	loadAutoGenerateCaptionsPreference,
	loadFloatingCameraPreviewPreference,
	loadRecordKeystrokesPreference,
	saveAutoGenerateCaptionsPreference,
	saveCountdownDelay,
	saveFloatingCameraPreviewPreference,
	saveRecordKeystrokesPreference,
	subscribeAutoGenerateCaptionsPreference,
	subscribeCountdownDelay,
	subscribeFloatingCameraPreviewPreference,
} from "./recordingPreferences";

class MemoryStorage {
	values = new Map<string, string>();
	getItem(key: string) {
		return this.values.get(key) ?? null;
	}
	setItem(key: string, value: string) {
		this.values.set(key, value);
	}
	removeItem(key: string) {
		this.values.delete(key);
	}
}

/** What another window sees: a `storage` event carrying the value this window wrote. */
function deliverStorageWrite(target: EventTarget, storage: MemoryStorage, key: string) {
	const event = new Event("storage") as Event & { key: string; newValue: string | null };
	event.key = key;
	event.newValue = storage.getItem(key);
	target.dispatchEvent(event);
}

let storage: MemoryStorage;
let target: EventTarget;
let settings: Map<string, unknown>;
let setCountdownDelay: ReturnType<typeof vi.fn>;

beforeEach(() => {
	storage = new MemoryStorage();
	target = new EventTarget();
	settings = new Map();
	setCountdownDelay = vi.fn(async () => ({ success: true }));
	const electronAPI = {
		getAppSetting: (key: string) => settings.get(key) ?? null,
		setAppSetting: (key: string, value: unknown) => {
			settings.set(key, value);
			return true;
		},
		setCountdownDelay,
	};
	vi.stubGlobal("localStorage", storage);
	vi.stubGlobal("electronAPI", electronAPI);
	vi.stubGlobal("window", Object.assign(target, { electronAPI }));
});
afterEach(() => vi.unstubAllGlobals());

describe("floating camera preview preference", () => {
	it("defaults to on and persists an explicit choice", () => {
		expect(loadFloatingCameraPreviewPreference()).toBe(true);
		saveFloatingCameraPreviewPreference(false);
		expect(settings.get(FLOATING_CAMERA_PREVIEW_SETTING)).toBe(false);
		expect(loadFloatingCameraPreviewPreference()).toBe(false);
	});

	it("tells other windows about a change", () => {
		const listener = vi.fn();
		const unsubscribe = subscribeFloatingCameraPreviewPreference(listener);
		saveFloatingCameraPreviewPreference(false);
		deliverStorageWrite(target, storage, FLOATING_CAMERA_PREVIEW_SETTING);
		expect(listener).toHaveBeenCalledWith(false);
		unsubscribe();
		saveFloatingCameraPreviewPreference(true);
		deliverStorageWrite(target, storage, FLOATING_CAMERA_PREVIEW_SETTING);
		expect(listener).toHaveBeenCalledTimes(1);
	});
});

describe("record keystrokes preference", () => {
	it("defaults to off and is saved where the main process reads it", () => {
		expect(loadRecordKeystrokesPreference()).toBe(false);
		settings.set(RECORD_KEYSTROKES_SETTING, "yes");
		expect(loadRecordKeystrokesPreference()).toBe(false);
		expect(saveRecordKeystrokesPreference(true)).toBe(true);
		expect(settings.get(RECORD_KEYSTROKES_SETTING)).toBe(true);
		expect(loadRecordKeystrokesPreference()).toBe(true);
	});
});

describe("auto-generate captions preference", () => {
	it("defaults to off, persists explicit values, and broadcasts changes", () => {
		expect(loadAutoGenerateCaptionsPreference()).toBe(false);
		settings.set(AUTO_GENERATE_CAPTIONS_SETTING, "true");
		expect(loadAutoGenerateCaptionsPreference()).toBe(false);

		const listener = vi.fn();
		const unsubscribe = subscribeAutoGenerateCaptionsPreference(listener);
		expect(saveAutoGenerateCaptionsPreference(true)).toBe(true);
		expect(settings.get(AUTO_GENERATE_CAPTIONS_SETTING)).toBe(true);
		expect(loadAutoGenerateCaptionsPreference()).toBe(true);

		deliverStorageWrite(target, storage, AUTO_GENERATE_CAPTIONS_SETTING);
		expect(listener).toHaveBeenCalledWith(true);

		unsubscribe();
		saveAutoGenerateCaptionsPreference(false);
		deliverStorageWrite(target, storage, AUTO_GENERATE_CAPTIONS_SETTING);
		expect(listener).toHaveBeenCalledTimes(1);
	});
});

describe("countdown default", () => {
	it("broadcasts only a saved delay", async () => {
		const listener = vi.fn();
		subscribeCountdownDelay(listener);
		expect(await saveCountdownDelay(5)).toBe(true);
		expect(setCountdownDelay).toHaveBeenCalledWith(5);
		deliverStorageWrite(target, storage, "framelo.recording.countdown-delay");
		expect(listener).toHaveBeenCalledWith(5);

		setCountdownDelay.mockResolvedValueOnce({ success: false });
		storage.values.clear();
		expect(await saveCountdownDelay(10)).toBe(false);
		expect(storage.getItem("framelo.recording.countdown-delay")).toBeNull();
	});
});

describe("preferences requests", () => {
	it("consumes a pending request once", () => {
		expect(takePreferencesRequest()).toBe(false);
		storage.setItem("framelo.open-preferences", "1");
		expect(takePreferencesRequest()).toBe(true);
		expect(takePreferencesRequest()).toBe(false);
	});

	it("matches ⌘,", () => {
		const key = { key: ",", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
		expect(isPreferencesShortcut({ ...key, metaKey: true })).toBe(true);
		expect(isPreferencesShortcut({ ...key, ctrlKey: true })).toBe(false);
		expect(isPreferencesShortcut({ ...key, metaKey: true, shiftKey: true })).toBe(false);
		expect(isPreferencesShortcut(key)).toBe(false);
	});
});
