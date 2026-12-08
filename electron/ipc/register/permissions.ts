import { clipboard, desktopCapturer, shell, systemPreferences } from "electron";
import * as ipc from "../../ipcCore/typedIpc";
import { getMacPrivacySettingsUrl } from "../../ipcCore/utils";

/**
 * The HUD probes both statuses on mount and again on every Record click, and each
 * system call costs 5-10 ms on macOS. A short cache collapses the repeats while still
 * noticing a grant made in System Settings within a couple of seconds.
 */
const PERMISSION_STATUS_CACHE_MS = 1500;
let accessibilityTrustedCache: { trusted: boolean; at: number } | null = null;
let screenStatusCache: { status: string; at: number } | null = null;

function getCachedAccessibilityTrusted(): boolean {
	const now = Date.now();
	if (
		accessibilityTrustedCache &&
		now - accessibilityTrustedCache.at < PERMISSION_STATUS_CACHE_MS
	) {
		return accessibilityTrustedCache.trusted;
	}
	const trusted = systemPreferences.isTrustedAccessibilityClient(false);
	accessibilityTrustedCache = { trusted, at: now };
	return trusted;
}

function getCachedScreenRecordingStatus(): string {
	const now = Date.now();
	if (screenStatusCache && now - screenStatusCache.at < PERMISSION_STATUS_CACHE_MS) {
		return screenStatusCache.status;
	}
	const status = systemPreferences.getMediaAccessStatus("screen");
	screenStatusCache = { status, at: now };
	return status;
}

export function registerPermissionHandlers() {
	ipc.handle("write-clipboard-text", (_event, text: string) => {
		try {
			clipboard.writeText(typeof text === "string" ? text : String(text ?? ""));
			return { success: true };
		} catch (error) {
			console.error("Failed to write to clipboard:", error);
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("open-external-url", async (_, url: string) => {
		try {
			// Security: only allow http/https URLs to prevent file:// or custom protocol abuse
			const parsed = new URL(url);
			if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
				return { success: false, error: `Blocked non-HTTP URL: ${parsed.protocol}` };
			}
			await shell.openExternal(url);
			return { success: true };
		} catch (error) {
			console.error("Failed to open URL:", error);
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("get-accessibility-permission-status", () => {
		return {
			success: true,
			trusted: getCachedAccessibilityTrusted(),
			prompted: false,
		};
	});

	ipc.handle("request-accessibility-permission", () => {
		accessibilityTrustedCache = null;
		return {
			success: true,
			trusted: systemPreferences.isTrustedAccessibilityClient(true),
			prompted: true,
		};
	});

	ipc.handle("get-screen-recording-permission-status", () => {
		try {
			return {
				success: true,
				status: getCachedScreenRecordingStatus(),
			};
		} catch (error) {
			console.error("Failed to get screen recording permission status:", error);
			return { success: false, status: "unknown", error: String(error) };
		}
	});

	ipc.handle("open-screen-recording-preferences", async () => {
		try {
			// First-time access must register Framelo in macOS before its settings row can be enabled.
			if (systemPreferences.getMediaAccessStatus("screen") === "not-determined") {
				try {
					await desktopCapturer.getSources({
						types: ["screen"],
						thumbnailSize: { width: 0, height: 0 },
					});
				} catch {
					// A denied prompt still needs the settings page so access can be enabled later.
				}
			}
			await shell.openExternal(getMacPrivacySettingsUrl("screen"));
			return { success: true };
		} catch (error) {
			console.error("Failed to open Screen Recording preferences:", error);
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("get-media-access-status", (_event, kind: unknown) => {
		if (kind !== "microphone" && kind !== "camera") {
			return { success: false, status: "unknown" as const, error: "Unknown media kind" };
		}
		try {
			return { success: true, status: systemPreferences.getMediaAccessStatus(kind) };
		} catch (error) {
			console.error(`Failed to get ${kind} permission status:`, error);
			return { success: false, status: "unknown" as const, error: String(error) };
		}
	});

	ipc.handle("request-media-access", async (_event, kind: unknown) => {
		if (kind !== "microphone" && kind !== "camera") {
			return { success: false, granted: false, error: "Unknown media kind" };
		}

		try {
			// macOS shows its prompt only once; after that, access is changed in System Settings.
			if (systemPreferences.getMediaAccessStatus(kind) === "not-determined") {
				return {
					success: true,
					granted: await systemPreferences.askForMediaAccess(kind),
				};
			}
			await shell.openExternal(getMacPrivacySettingsUrl(kind));
			return { success: true, granted: false };
		} catch (error) {
			console.error(`Failed to request ${kind} access:`, error);
			return { success: false, granted: false, error: String(error) };
		}
	});

	ipc.handle("open-accessibility-preferences", async () => {
		try {
			await shell.openExternal(getMacPrivacySettingsUrl("accessibility"));
			return { success: true };
		} catch (error) {
			console.error("Failed to open Accessibility preferences:", error);
			return { success: false, error: String(error) };
		}
	});
}
