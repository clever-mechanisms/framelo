import fs from "node:fs/promises";
import { app, BrowserWindow } from "electron";
import {
	type AppShellPreferences,
	REMEMBER_LAST_AREA_SETTING,
} from "../../../shared/domain/appShell";
import { hasAppSetting, readAppSettingsStore, writeAppSettingsStore } from "../../appSettingsStore";
import { getAppShellPreferences, setAppShellPreferences } from "../../dockVisibility";
import {
	COUNTDOWN_SETTINGS_FILE,
	RECORDINGS_SETTINGS_FILE,
	SHORTCUTS_FILE,
} from "../../ipcCore/constants";
import { ipcState } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { getScreen, parseJsonWithByteOrderMark } from "../../ipcCore/utils";
import { getCountdownController } from "../countdown";
import { notifyLastCaptureAreaChanged } from "../recording/lastArea";
import {
	createRecordingPreferencesStore,
	pickRendererRecordingPreferences,
} from "../settings/recordingPreferencesStore";

const BROWSER_MICROPHONE_PROFILE_ENV = "FRAMELO_BROWSER_MIC_PROFILE";
const DEFAULT_BROWSER_MICROPHONE_PROFILE = "no-agc";
const recordingPreferencesStore = createRecordingPreferencesStore(RECORDINGS_SETTINGS_FILE);
const BROWSER_MICROPHONE_PROFILES = new Set([
	"processed",
	"no-agc",
	"no-echo",
	"no-noise-suppression",
	"raw",
]);

function getBrowserMicrophoneProfileFromEnv() {
	const requested = process.env[BROWSER_MICROPHONE_PROFILE_ENV]?.trim() || null;
	const normalized = requested?.toLowerCase() ?? DEFAULT_BROWSER_MICROPHONE_PROFILE;
	return {
		browserMicrophoneProfile: BROWSER_MICROPHONE_PROFILES.has(normalized)
			? normalized
			: DEFAULT_BROWSER_MICROPHONE_PROFILE,
		requestedBrowserMicrophoneProfile: requested,
	};
}

export function registerSettingsHandlers(applyShell?: (preferences: AppShellPreferences) => void) {
	ipc.handle("get-app-shell-preferences", getAppShellPreferences);
	ipc.handle("set-app-shell-preferences", (_event, patch) => {
		const preferences = setAppShellPreferences(patch);
		applyShell?.(preferences);
		return preferences;
	});
	ipc.handle("app:getVersion", () => {
		return app.getVersion();
	});

	ipc.handle("get-window-chrome", (event) => {
		const win = BrowserWindow.fromWebContents(event.sender);
		return {
			trafficLightsVisible: !!win && !win.isFullScreen() && !win.isSimpleFullScreen(),
		};
	});

	ipc.onSync("app-settings:get", (event, key: unknown) => {
		try {
			if (typeof key !== "string" || key.length === 0) {
				event.returnValue = { success: false, value: null };
				return;
			}

			const store = readAppSettingsStore();
			event.returnValue = {
				success: true,
				value: hasAppSetting(store, key) ? store[key] : null,
			};
		} catch (error) {
			console.error("Failed to read app setting:", error);
			event.returnValue = { success: false, value: null };
		}
	});

	ipc.onSync("app-settings:set", (event, key: unknown, value: unknown) => {
		try {
			if (typeof key !== "string" || key.length === 0) {
				event.returnValue = { success: false };
				return;
			}

			const store = readAppSettingsStore();
			store[key] = value;
			writeAppSettingsStore(store);
			if (key === REMEMBER_LAST_AREA_SETTING) notifyLastCaptureAreaChanged();
			event.returnValue = { success: true };
		} catch (error) {
			console.error("Failed to save app setting:", error);
			event.returnValue = { success: false };
		}
	});

	ipc.handle("get-shortcuts", async () => {
		try {
			const data = await fs.readFile(SHORTCUTS_FILE, "utf-8");
			return parseJsonWithByteOrderMark(data);
		} catch {
			return null;
		}
	});

	ipc.handle("save-shortcuts", async (_, shortcuts: unknown) => {
		try {
			await fs.writeFile(SHORTCUTS_FILE, JSON.stringify(shortcuts, null, 2), "utf-8");
			return { success: true };
		} catch (error) {
			console.error("Failed to save shortcuts:", error);
			return { success: false, error: String(error) };
		}
	});

	// ---------------------------------------------------------------------------
	// Countdown timer before recording
	// ---------------------------------------------------------------------------
	ipc.handle("get-recording-preferences", async () => {
		try {
			const parsed = await recordingPreferencesStore.read();
			return {
				success: true,
				microphoneEnabled: parsed.microphoneEnabled === true,
				microphoneDeviceId:
					typeof parsed.microphoneDeviceId === "string"
						? parsed.microphoneDeviceId
						: undefined,
				systemAudioEnabled: parsed.systemAudioEnabled === true,
				webcamEnabled: parsed.webcamEnabled === true,
				webcamDeviceId:
					typeof parsed.webcamDeviceId === "string" ? parsed.webcamDeviceId : undefined,
			};
		} catch {
			return {
				success: true,
				microphoneEnabled: false,
				microphoneDeviceId: undefined,
				systemAudioEnabled: false,
				webcamEnabled: false,
				webcamDeviceId: undefined,
			};
		}
	});

	ipc.handle("get-recording-audio-lab-config", () => {
		return getBrowserMicrophoneProfileFromEnv();
	});

	ipc.handle("set-recording-preferences", async (_, prefs: unknown) => {
		try {
			await recordingPreferencesStore.update(pickRendererRecordingPreferences(prefs));
			return { success: true };
		} catch (error) {
			console.error("Failed to save recording preferences:", error);
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("get-countdown-delay", async () => {
		try {
			const content = await fs.readFile(COUNTDOWN_SETTINGS_FILE, "utf-8");
			const parsed = parseJsonWithByteOrderMark<{ delay?: number }>(content);
			return { success: true, delay: parsed.delay ?? 3 };
		} catch {
			return { success: true, delay: 3 };
		}
	});

	ipc.handle("set-countdown-delay", async (_, delay: number) => {
		try {
			await fs.writeFile(
				COUNTDOWN_SETTINGS_FILE,
				JSON.stringify({ delay }, null, 2),
				"utf-8",
			);
			return { success: true };
		} catch (error) {
			console.error("Failed to save countdown delay:", error);
			return { success: false, error: String(error) };
		}
	});

	// Preferences > Recording offers 120 fps only when a display refreshes that fast.
	ipc.handle("get-max-display-refresh-rate", () =>
		Math.max(
			0,
			...getScreen()
				.getAllDisplays()
				.map((display) => display.displayFrequency || 0),
		),
	);

	ipc.handle("start-countdown", (_, seconds: number) => getCountdownController().start(seconds));
	ipc.handle("cancel-countdown", () => getCountdownController().cancel());

	ipc.handle("get-active-countdown", () => {
		return {
			success: true,
			seconds: ipcState.countdownInProgress ? ipcState.countdownRemaining : null,
		};
	});
}
