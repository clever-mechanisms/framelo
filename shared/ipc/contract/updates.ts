/** IPC for app updates: downloading, installing or deferring them, and the update toast. */
import type { UpdateToastPayload } from "../types";
import type { Ok } from "./results";

export interface UpdatesInvokeContract {
	"install-downloaded-update": { args: []; result: Ok };
	"download-available-update": {
		args: [installAfterDownload?: boolean];
		result: { success: boolean; message?: string };
	};
	"defer-downloaded-update": {
		args: [delayMs?: number];
		result: { success: boolean; message?: string };
	};
	"dismiss-update-toast": { args: []; result: Ok };
	"get-current-update-toast-payload": { args: []; result: UpdateToastPayload | null };
	"get-experimental-updates-enabled": { args: []; result: boolean };
	"set-experimental-updates-enabled": {
		args: [enabled: boolean];
		result: { success: boolean; enabled: boolean; error?: string };
	};
	"preview-update-toast": { args: []; result: Ok };
	"check-for-app-updates": { args: []; result: { success: boolean; logPath: string } };
}

export interface UpdatesEventContract {
	"update-toast-state": [payload: UpdateToastPayload | null];
}
