import type { BrowserWindow } from "electron";
import { createAppWindow, loadRendererWindow } from "./appWindow";
import { notifyHudEditorMode, resetHudRecordingPreparation } from "./hudEditorModeState";
import {
	applyHudOverlayCaptureProtection,
	clearHudCaptureStarting,
	getHudOverlayCaptureProtectionEnabled,
	reassertHudOverlayCaptureProtection,
} from "./hudOverlayCaptureProtection";
import {
	applyHudOverlayBounds,
	cancelHudCompactDrag,
	getHudOverlayBounds,
	resetHudOverlayLayout,
	watchHudOverlayDisplays,
} from "./hudOverlayLayout";
import { getHudOverlayWindow, hudOverlay } from "./hudOverlayState";
import * as ipc from "./ipcCore/typedIpc";
import { getUpdateToastWindow } from "./updateToastWindow";

let hudOverlayIgnoringMouse = true;
let hudOverlaySourceSelectionActive = false;
/** Last native setIgnoreMouseEvents value applied to the HUD (null = unknown). */
let hudOverlayNativeIgnoreMouse: boolean | null = null;

function setHudOverlayNativeIgnoreMouse(win: BrowserWindow, ignore: boolean) {
	if (win === hudOverlay.window) {
		hudOverlayNativeIgnoreMouse = ignore;
	}
	if (ignore) {
		win.setIgnoreMouseEvents(true, { forward: true });
		return;
	}
	win.setIgnoreMouseEvents(false);
}

export function setHudOverlayMousePassthrough(ignore: boolean) {
	hudOverlayIgnoringMouse =
		hudOverlaySourceSelectionActive && !hudOverlay.recordingActive ? true : ignore;

	const hud = hudOverlay.window;
	if (!hud || hud.isDestroyed()) {
		return;
	}

	// The renderer reports hover on every element boundary. Skip redundant
	// native calls.
	if (hudOverlayNativeIgnoreMouse === ignore) {
		return;
	}

	if (hudOverlay.recordingActive) {
		applyHudOverlayBounds();
	}

	setHudOverlayNativeIgnoreMouse(hud, ignore);
}

export function setHudOverlaySourceSelectionActive(active: boolean) {
	hudOverlaySourceSelectionActive = active;
	if (hudOverlaySourceSelectionActive) {
		applyHudOverlayBounds();
		return;
	}

	setHudOverlayMousePassthrough(hudOverlayIgnoringMouse);
}

/** Shows the HUD once; it waits behind a visible update toast, which shows it on close. */
function createHudFirstShow(win: BrowserWindow) {
	let hasShownHudWindow = false;
	return () => {
		if (hasShownHudWindow || win.isDestroyed()) {
			return;
		}
		if (getUpdateToastWindow()?.isVisible()) {
			hudOverlay.hiddenForUpdateToast = true;
			return;
		}
		hasShownHudWindow = true;
		// Showing or changing native window state can recreate platform window
		// flags. Reassert capture protection on both sides of the transition.
		applyHudOverlayCaptureProtection(win);
		win.show();
		win.moveTop();
		applyHudOverlayCaptureProtection(win);
	};
}

/**
 * Lets the renderer pause work (e.g. the live webcam preview) while the HUD is hidden;
 * backgroundThrottling:false keeps the Page Visibility API reporting "visible" even then.
 */
function forwardHudVisibility(win: BrowserWindow) {
	const sendHudVisibility = (visible: boolean) => {
		if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
			ipc.send(win.webContents, "hud-overlay-visibility-changed", visible);
		}
	};
	const handleHudShown = () => {
		// Native window state can be rebuilt on show; re-apply passthrough on
		// the next request instead of trusting the cached value.
		if (hudOverlay.window === win) {
			hudOverlayNativeIgnoreMouse = null;
		}
		sendHudVisibility(true);
	};
	win.on("show", handleHudShown);
	win.on("restore", handleHudShown);
	win.on("hide", () => sendHudVisibility(false));
	win.on("minimize", () => sendHudVisibility(false));
}

/** Shows the HUD when its renderer is ready, with timed fallbacks. Returns the unsubscribe. */
function showHudWhenReady(win: BrowserWindow, perfStart: number, showHudWindow: () => void) {
	win.webContents.on("did-finish-load", () => {
		console.log(`[PERF:MAIN] HUD Window: did-finish-load in ${Date.now() - perfStart}ms`);
		// Safety fallback if renderer-ready signal never arrives.
		setTimeout(() => {
			showHudWindow();
		}, 1800);
	});

	// Safety net in case did-finish-load never fires: show the window after
	// ready-to-show so the HUD still appears.
	win.once("ready-to-show", () => {
		setTimeout(() => {
			if (!win.isDestroyed() && !win.isVisible()) {
				showHudWindow();
			}
		}, 500);
	});

	const handleHudRendererReady = () => {
		if (!win.isDestroyed()) {
			console.log(`[PERF:MAIN] HUD Window: renderer-ready in ${Date.now() - perfStart}ms`);
			showHudWindow();
		}
	};
	return ipc.on("hud-overlay-renderer-ready", handleHudRendererReady);
}

function forgetHudOverlayWindow(win: BrowserWindow) {
	if (hudOverlay.window !== win) {
		return;
	}
	hudOverlay.window = null;
	hudOverlayNativeIgnoreMouse = null;
	cancelHudCompactDrag();
	resetHudRecordingPreparation();
	clearHudCaptureStarting();
	hudOverlay.recordingActive = false;
}

export function createHudOverlayWindow(): BrowserWindow {
	const perfStart = Date.now();
	getHudOverlayCaptureProtectionEnabled();
	resetHudOverlayLayout();
	hudOverlayNativeIgnoreMouse = null;
	const initialBounds = getHudOverlayBounds();

	const win = createAppWindow(
		{
			width: initialBounds.width,
			height: initialBounds.height,
			x: initialBounds.x,
			y: initialBounds.y,
			frame: false,
			transparent: true,
			backgroundColor: "#00000000",
			resizable: false,
			alwaysOnTop: true,
			skipTaskbar: true,
			focusable: false,
			hasShadow: false,
			show: false,
		},
		{ webSecurity: false, backgroundThrottling: false },
	);
	// Keep the recording controls and webcam above normal and full-screen apps.
	// Transparent regions remain click-through via setIgnoreMouseEvents().
	win.setAlwaysOnTop(true, "screen-saver");
	win.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: true,
		skipTransformProcessType: true,
	});

	const showHudWindow = createHudFirstShow(win);

	applyHudOverlayCaptureProtection(win);
	win.on("show", () => {
		if (!win.isDestroyed()) {
			applyHudOverlayCaptureProtection(win);
		}
	});
	forwardHudVisibility(win);

	hudOverlayIgnoringMouse = !hudOverlay.recordingActive;
	// hudOverlay.window is assigned below; record the native state directly.
	setHudOverlayNativeIgnoreMouse(win, hudOverlayIgnoringMouse);
	hudOverlayNativeIgnoreMouse = hudOverlayIgnoringMouse;

	const stopListeningForHudRendererReady = showHudWhenReady(win, perfStart, showHudWindow);

	hudOverlay.window = win;

	const stopWatchingDisplays = watchHudOverlayDisplays();

	win.on("closed", () => {
		stopListeningForHudRendererReady();
		stopWatchingDisplays();
		forgetHudOverlayWindow(win);
	});

	void loadRendererWindow(win, { windowType: "hud-overlay" });

	return win;
}

export function setHudOverlayRecordingActive(recording: boolean): void {
	clearHudCaptureStarting();
	hudOverlay.recordingActive = Boolean(recording);
	notifyHudEditorMode();
	applyHudOverlayBounds();
	reassertHudOverlayCaptureProtection();
	// Start in passthrough mode. Forwarded pointer movement lets the renderer
	// make the visible HUD controls interactive when the pointer reaches them,
	// while transparent parts never block the recorded application.
	setHudOverlayMousePassthrough(true);
}

/** Shows the HUD again once the update toast that stood in for it is gone. */
export function restoreHudAfterUpdateToast(): void {
	if (!hudOverlay.hiddenForUpdateToast) {
		return;
	}

	hudOverlay.hiddenForUpdateToast = false;
	const hud = getHudOverlayWindow();
	if (!hud) {
		return;
	}

	hud.show();
	hud.moveTop();
	setHudOverlayMousePassthrough(hudOverlayIgnoringMouse);
}
