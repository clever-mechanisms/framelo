import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { app, BrowserWindow, systemPreferences } from "electron";
import { writeAppSetting } from "../../appSettingsStore";
import { IS_E2E_RUN } from "../../e2eGuard";
import { setHudRecordingPreparationActive } from "../../hudEditorModeState";
import { getHudOverlayWindow } from "../../hudOverlayState";
import { createHudOverlayWindow } from "../../hudOverlayWindow";
import { ipcState, setSelectedSource } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type { SelectedSource, WindowBounds } from "../../ipcCore/types";
import { parseWindowId } from "../../ipcCore/utils";
import { getExistingEditorWindow, hasEditorUnsavedChanges } from "../../mainWindows";
import { createRecordingEditorNavigation } from "../../recordingEditorNavigation";
import { getSessionCaptureSource } from "../captureSelection";
import { stopWindowBoundsCapture } from "../cursor/bounds";
import { cursorCaptureSession } from "../cursor/captureSession";
import { isExportInProgress } from "../export/exportActivity";
import { saveLastCaptureArea } from "../recording/lastArea";
import { getDesktopSources } from "../sources/desktopSources";

const execFileAsync = promisify(execFile);

export function broadcastSelectedSourceChange() {
	for (const window of BrowserWindow.getAllWindows()) {
		if (!window.isDestroyed()) {
			ipc.send(window.webContents, "selected-source-changed", ipcState.selectedSource);
		}
	}
}

export function rememberAreaSource(source: SelectedSource) {
	if (source.area && source.display_id && source.id === "area:" + source.display_id) {
		saveLastCaptureArea({ ...source.area, displayId: Number(source.display_id) });
	}
}

export async function bringSelectedWindowForward(
	source: SelectedSource,
): Promise<WindowBounds | null> {
	const windowId = parseWindowId(source.id);
	// An e2e run must never bring another app forward on the machine it runs on.
	if (!windowId || IS_E2E_RUN) return null;

	try {
		const rawAppName = source.appName || source.name?.split(" — ")[0]?.trim();
		const appName = rawAppName && /^[\w .&()+'-]{1,64}$/.test(rawAppName) ? rawAppName : null;
		if (!appName) return null;
		await execFileAsync("/usr/bin/open", ["-a", appName], { timeout: 2000 });
		try {
			systemPreferences?.isTrustedAccessibilityClient?.(true);
			const { stdout } = await execFileAsync(
				"/usr/bin/osascript",
				[
					"-e",
					"on run argv",
					"-e",
					'tell application "System Events" to tell process (item 1 of argv)',
					"-e",
					"repeat with candidate in windows",
					"-e",
					"try",
					"-e",
					'if value of attribute "AXWindowNumber" of candidate is (item 2 of argv) as integer then',
					"-e",
					'perform action "AXRaise" of candidate',
					"-e",
					"set windowPosition to position of candidate",
					"-e",
					"set windowSize to size of candidate",
					"-e",
					'return ((item 1 of windowPosition) as text) & "," & ((item 2 of windowPosition) as text) & "," & ((item 1 of windowSize) as text) & "," & ((item 2 of windowSize) as text)',
					"-e",
					"end if",
					"-e",
					"end try",
					"-e",
					"end repeat",
					"-e",
					"end tell",
					"-e",
					"end run",
					"--",
					appName,
					String(windowId),
				],
				{ timeout: 2000 },
			);
			const [x, y, width, height] = stdout.trim().split(",").map(Number);
			// ScreenCaptureKit captures the window's own content, so capture need
			// not wait for the raise to finish compositing.
			if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
				return { x, y, width, height };
			}
		} catch {
			// App activation still works without macOS Accessibility permission.
		}
	} catch {
		// Raising the source is best-effort; selection and capture can still continue.
	}
	return null;
}

export function registerSourceHandlers({
	createEditorWindow,
	createSourceSelectorWindow,
	getSourceSelectorWindow,
}: {
	createEditorWindow: () => void;
	createSourceSelectorWindow: () => BrowserWindow;
	getSourceSelectorWindow: () => BrowserWindow | null;
}) {
	const getIdleEditorWindow = () =>
		hasEditorUnsavedChanges() || isExportInProgress() ? null : getExistingEditorWindow();
	const recordingNavigation = createRecordingEditorNavigation(
		createEditorWindow,
		getIdleEditorWindow,
	);
	ipc.handle("get-sources", (_, opts) => getDesktopSources(opts));

	ipc.handle("select-source", async (event, source: SelectedSource) => {
		if (cursorCaptureSession.active) return ipcState.selectedSource;
		const fromSelector = getSourceSelectorWindow()?.webContents === event.sender;
		if (source.id?.startsWith("window:")) {
			await bringSelectedWindowForward(source);
		}
		if (cursorCaptureSession.active) return ipcState.selectedSource;
		if (fromSelector && getSourceSelectorWindow()?.webContents !== event.sender)
			return ipcState.selectedSource;
		rememberAreaSource(source);
		setSelectedSource(source);
		broadcastSelectedSourceChange();
		stopWindowBoundsCapture();
		const sourceSelectorWin = getSourceSelectorWindow();
		if (sourceSelectorWin) {
			sourceSelectorWin.close();
		}
		app.focus({ steal: true });
		return ipcState.selectedSource;
	});

	ipc.handle("get-selected-source", () => {
		return getSessionCaptureSource();
	});

	ipc.handle("open-source-selector", async () => {
		if (cursorCaptureSession.active) return;
		const sourceSelectorWin = getSourceSelectorWindow();
		if (sourceSelectorWin) {
			sourceSelectorWin.focus();
			return;
		}
		createSourceSelectorWindow();
	});
	ipc.handle("show-recording-hud", (event) => {
		setHudRecordingPreparationActive(true);
		recordingNavigation.setReturnWindow(BrowserWindow.fromWebContents(event.sender));
		const hud = getHudOverlayWindow();
		if (hud && !hud.isDestroyed()) {
			hud.show();
			hud.focus();
		} else {
			createHudOverlayWindow();
		}
	});
	ipc.handle("show-recording-permissions", () => {
		if (cursorCaptureSession.active) return;
		writeAppSetting("framelo.onboarding.permissionsRequested", true);
		setHudRecordingPreparationActive(false);
		recordingNavigation.open(false);
		for (const window of BrowserWindow.getAllWindows()) {
			if (!window.isDestroyed())
				ipc.send(window.webContents, "recording-permissions-requested");
		}
	});
	const openDashboard = () => {
		setHudRecordingPreparationActive(false);
		recordingNavigation.open(false);
	};
	ipc.handle("show-project-dashboard", openDashboard);
	const switchToEditor = () => {
		setHudRecordingPreparationActive(false);
		console.log("[switch-to-editor] Opening editor window");
		const sourceSelectorWin = getSourceSelectorWindow();
		if (sourceSelectorWin && !sourceSelectorWin.isDestroyed()) {
			sourceSelectorWin.close();
		}
		recordingNavigation.open();
	};
	ipc.handle("switch-to-editor", switchToEditor);
	return { switchToEditor, openDashboard };
}
