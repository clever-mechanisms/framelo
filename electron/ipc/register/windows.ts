import { app, BrowserWindow } from "electron";
import { isBenchExportLaunch } from "../../benchExportLaunch";
import { resolveEditorStartupView } from "../../editorStartupView";
import { getHudEditorMode } from "../../hudEditorModeState";
import {
	finishHudCaptureStartup,
	getHudOverlayCaptureProtectionEnabled,
	setHudOverlayCaptureProtectionEnabled,
} from "../../hudOverlayCaptureProtection";
import {
	getHudOverlayBarLayoutState,
	handleHudOverlayDrag,
	reportHudOverlayBarOffset,
	setHudOverlayWebcamPreviewVisible,
} from "../../hudOverlayLayout";
import { getHudOverlayWindow } from "../../hudOverlayState";
import {
	setHudOverlayMousePassthrough,
	setHudOverlaySourceSelectionActive,
} from "../../hudOverlayWindow";
import { ipcState } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { setEditorHasUnsavedChanges } from "../../mainWindows";

function registerEditorStartupHandlers() {
	// Synchronous and metadata-only so the HTML boot shell matches its destination,
	// including reloads of a Home window after a fresh recording finishes.
	ipc.onSync("get-editor-startup-view", (event) => {
		event.returnValue = resolveEditorStartupView({
			projectPath: ipcState.currentProjectPath,
			videoPath: ipcState.currentVideoPath,
			recordingVideoPath: ipcState.currentRecordingSession?.videoPath,
			devInput: process.env.FRAMELO_DEV_OPEN_RECORDING_INPUT,
			benchExport: isBenchExportLaunch(),
		});
	});

	ipc.handle("get-editor-mode", getHudEditorMode);

	ipc.on("set-has-unsaved-changes", (_event, hasChanges: boolean) => {
		setEditorHasUnsavedChanges(hasChanges);
	});
}

function registerHudCaptureProtectionHandlers() {
	ipc.handle("finish-recording-startup", () => {
		finishHudCaptureStartup();
	});

	ipc.handle("get-hud-overlay-capture-protection", () => ({
		success: true,
		enabled: getHudOverlayCaptureProtectionEnabled(),
	}));

	ipc.handle("set-hud-overlay-capture-protection", (_event, enabled: boolean) => ({
		success: true,
		enabled: setHudOverlayCaptureProtectionEnabled(Boolean(enabled)),
	}));
}

function registerHudOverlayHandlers() {
	ipc.on("hud-overlay-set-ignore-mouse", (_event, ignore: boolean) => {
		setHudOverlayMousePassthrough(Boolean(ignore));
	});

	ipc.on("hud-overlay-set-source-selection-active", (_event, active: boolean) => {
		setHudOverlaySourceSelectionActive(Boolean(active));
	});

	// screenX/screenY are kept for API compatibility; main reads the cursor itself.
	ipc.on(
		"hud-overlay-drag",
		(_event, phase: string, _screenX: number, _screenY: number, details?: unknown) => {
			handleHudOverlayDrag(phase, details);
		},
	);

	ipc.on("hud-overlay-report-bar-offset", (_event, x: unknown, y: unknown, epoch: unknown) => {
		reportHudOverlayBarOffset(x, y, epoch);
	});

	ipc.handle("get-hud-overlay-bar-layout", () => getHudOverlayBarLayoutState());

	ipc.on("hud-overlay-close", () => {
		const hud = getHudOverlayWindow();
		if (hud) {
			console.log("[main] Closing HUD window via hud-overlay-close");
			hud.close();
		}

		// If this was the last window (or we are in a state where we should quit), do it.
		// We use a small delay to allow window.close() to propagate.
		setTimeout(() => {
			const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
			if (windows.length === 0) {
				console.log("[main] No windows left, quitting app");
				app.quit();
			}
		}, 100);
	});

	ipc.on("hud-overlay-hide", () => {
		getHudOverlayWindow()?.minimize();
	});

	ipc.on("hud-overlay-set-webcam-preview-visible", (_event, visible: boolean) => {
		setHudOverlayWebcamPreviewVisible(Boolean(visible));
	});
}

/** The editor window state and boot view, and the recorder bar (HUD) window's own channels. */
export function registerWindowHandlers() {
	registerEditorStartupHandlers();
	registerHudCaptureProtectionHandlers();
	registerHudOverlayHandlers();
}
