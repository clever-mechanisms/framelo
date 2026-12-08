import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";
import { shouldProtectHudCapture } from "../src/lib/hudCaptureProtection";
import { USER_DATA_PATH } from "./appPaths";
import { getHudOverlayWindow, hudOverlay } from "./hudOverlayState";
import { closeAfterRecordingCardWindow } from "./windows";

const HUD_OVERLAY_SETTINGS_FILE = path.join(USER_DATA_PATH, "hud-overlay-settings.json");

let hudOverlayHiddenFromCapture = true;
let hudOverlayCaptureProtectionLoaded = false;
let hudCaptureStarting = false;

function loadHudOverlayCaptureProtectionSetting(): boolean {
	if (hudOverlayCaptureProtectionLoaded) {
		return hudOverlayHiddenFromCapture;
	}

	hudOverlayCaptureProtectionLoaded = true;

	try {
		if (!fs.existsSync(HUD_OVERLAY_SETTINGS_FILE)) {
			return hudOverlayHiddenFromCapture;
		}

		const raw = fs.readFileSync(HUD_OVERLAY_SETTINGS_FILE, "utf-8");
		const parsed = JSON.parse(raw) as { hiddenFromCapture?: unknown };
		if (typeof parsed.hiddenFromCapture === "boolean") {
			hudOverlayHiddenFromCapture = parsed.hiddenFromCapture;
		}
	} catch {
		// Ignore settings read failures and fall back to defaults.
	}

	return hudOverlayHiddenFromCapture;
}

function persistHudOverlayCaptureProtectionSetting(enabled: boolean): void {
	try {
		fs.writeFileSync(
			HUD_OVERLAY_SETTINGS_FILE,
			JSON.stringify({ hiddenFromCapture: enabled }, null, 2),
			"utf-8",
		);
	} catch {
		// Ignore settings write failures and keep runtime state working.
	}
}

export function getHudOverlayCaptureProtectionEnabled(): boolean {
	return loadHudOverlayCaptureProtectionSetting();
}

/** Applies the saved setting to `hud` for the current recording state. */
export function applyHudOverlayCaptureProtection(hud: BrowserWindow): void {
	try {
		// Keep the idle HUD visible to screenshots and other capture applications.
		hud.setContentProtection(
			shouldProtectHudCapture(
				hudOverlayHiddenFromCapture,
				hudOverlay.recordingActive,
				hudCaptureStarting,
			),
		);
	} catch (error) {
		console.warn("Failed to apply HUD capture protection:", error);
	}
}

export function reassertHudOverlayCaptureProtection(): boolean {
	// Loading first: applying reads the loaded setting.
	const enabled = loadHudOverlayCaptureProtectionSetting();
	const hud = getHudOverlayWindow();
	if (hud) applyHudOverlayCaptureProtection(hud);
	return enabled;
}

export function beginHudCaptureProtection(): void {
	hudCaptureStarting = true;
	// A new capture never records the previous recording's card.
	closeAfterRecordingCardWindow();
	reassertHudOverlayCaptureProtection();
}

/** Ends the start-up window without touching the HUD (the caller reasserts). */
export function clearHudCaptureStarting(): void {
	hudCaptureStarting = false;
}

export function finishHudCaptureStartup(): void {
	hudCaptureStarting = false;
	reassertHudOverlayCaptureProtection();
}

export function setHudOverlayCaptureProtectionEnabled(enabled: boolean): boolean {
	loadHudOverlayCaptureProtectionSetting();
	hudOverlayHiddenFromCapture = enabled;
	persistHudOverlayCaptureProtectionSetting(hudOverlayHiddenFromCapture);

	reassertHudOverlayCaptureProtection();

	return hudOverlayHiddenFromCapture;
}
