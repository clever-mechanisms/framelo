/** IPC for preferences: app settings, shortcuts, global hotkeys and recording preferences. */
import type { AppShellPreferences } from "../../domain/appShell";
import type {
	GlobalHotkey,
	GlobalHotkeyAction,
	GlobalHotkeyProblem,
	GlobalHotkeysState,
} from "../../domain/globalHotkeys";
import type { RecordingPreferences } from "../types";
import type { OkOrError } from "./results";

export type SetGlobalHotkeyResult =
	| { success: true; state: GlobalHotkeysState }
	| {
			success: false;
			state: GlobalHotkeysState;
			problem: GlobalHotkeyProblem;
			conflictWith?: GlobalHotkeyAction;
	  };

export interface SettingsInvokeContract {
	"get-app-shell-preferences": { args: []; result: AppShellPreferences & { success: true } };
	"set-app-shell-preferences": {
		args: [prefs: Partial<AppShellPreferences>];
		result: AppShellPreferences & { success: true };
	};
	// Global hotkeys
	"get-global-hotkeys": { args: []; result: GlobalHotkeysState };
	"set-global-hotkey": {
		args: [action: GlobalHotkeyAction, hotkey: GlobalHotkey | null];
		result: SetGlobalHotkeyResult;
	};
	"set-global-hotkeys-suspended": { args: [suspended: boolean]; result: void };

	// Settings
	"get-shortcuts": { args: []; result: Record<string, unknown> | null };
	"save-shortcuts": { args: [shortcuts: unknown]; result: OkOrError };
	"app:getVersion": { args: []; result: string };
	"announcements:get": { args: []; result: unknown };
	"get-recording-preferences": {
		args: [];
		result: {
			success: boolean;
			microphoneEnabled: boolean;
			microphoneDeviceId?: string;
			systemAudioEnabled: boolean;
			webcamEnabled: boolean;
			webcamDeviceId?: string;
		};
	};
	"get-recording-audio-lab-config": {
		args: [];
		result: {
			browserMicrophoneProfile: string;
			requestedBrowserMicrophoneProfile: string | null;
		};
	};
	"set-recording-preferences": { args: [prefs: RecordingPreferences]; result: OkOrError };
	"get-countdown-delay": { args: []; result: { success: boolean; delay: number } };
	"set-countdown-delay": { args: [delay: number]; result: OkOrError };
	"get-max-display-refresh-rate": { args: []; result: number };
}

export interface SettingsSyncContract {
	"app-settings:get": { args: [key: string]; result: { success: boolean; value?: unknown } };
	"app-settings:set": { args: [key: string, value: unknown]; result: { success: boolean } };
}

export interface SettingsEventContract {
	"global-hotkey": [action: GlobalHotkeyAction];
}
