/** IPC for bundled assets, local files, the clipboard, external URLs and OS permissions. */
import type { OkOrError } from "./results";

type AccessibilityPermissionResult = {
	success: boolean;
	trusted: boolean;
	prompted: boolean;
	error?: string;
};

export interface SystemInvokeContract {
	// Assets
	"get-asset-base-path": { args: []; result: string | null };
	"list-asset-directory": {
		args: [relativeDir: string];
		result: { success: boolean; files?: string[]; error?: string };
	};
	"read-local-file": {
		args: [filePath: string];
		result: { success: boolean; data?: Uint8Array; error?: string };
	};
	"generate-wallpaper-thumbnail": {
		args: [filePath: string];
		result: { success: boolean; data?: Uint8Array; error?: string };
	};
	"get-local-media-url": {
		args: [filePath: string];
		result: { success: true; url: string } | { success: false };
	};

	// System
	"write-clipboard-text": { args: [text: string]; result: OkOrError };
	"copy-file-to-clipboard": { args: [filePath: string]; result: OkOrError };
	"open-external-url": { args: [url: string]; result: OkOrError };
	"get-accessibility-permission-status": { args: []; result: AccessibilityPermissionResult };
	"request-accessibility-permission": { args: []; result: AccessibilityPermissionResult };
	"get-screen-recording-permission-status": {
		args: [];
		result: { success: boolean; status: string; error?: string };
	};
	"open-screen-recording-preferences": { args: []; result: OkOrError };
	"open-accessibility-preferences": { args: []; result: OkOrError };
	"get-media-access-status": {
		args: [kind: "microphone" | "camera"];
		result: {
			success: boolean;
			status: "not-determined" | "granted" | "denied" | "restricted" | "unknown";
			error?: string;
		};
	};
	"request-media-access": {
		args: [kind: "microphone" | "camera"];
		result: { success: boolean; granted: boolean; error?: string };
	};
}
