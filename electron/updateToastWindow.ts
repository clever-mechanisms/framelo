import type { BrowserWindow } from "electron";
import { createAppWindow, getScreen, loadRendererWindow } from "./appWindow";
import { getHudOverlayWindow, hudOverlay } from "./hudOverlayState";

const UPDATE_TOAST_WIDTH = 420;
const UPDATE_TOAST_HEIGHT = 172;
const UPDATE_TOAST_EDGE_MARGIN_DIP = 16;

let updateToastWindow: BrowserWindow | null = null;

/** Bottom-centered on the HUD's display, or on the primary display without a HUD. */
function getUpdateToastBounds() {
	const hudWindow = getHudOverlayWindow();
	const display = hudWindow
		? getScreen().getDisplayMatching(hudWindow.getBounds())
		: getScreen().getPrimaryDisplay();
	const { workArea } = display;
	return {
		x: Math.round(workArea.x + (workArea.width - UPDATE_TOAST_WIDTH) / 2),
		y: Math.round(
			workArea.y + workArea.height - UPDATE_TOAST_HEIGHT - UPDATE_TOAST_EDGE_MARGIN_DIP,
		),
		width: UPDATE_TOAST_WIDTH,
		height: UPDATE_TOAST_HEIGHT,
	};
}

export function positionUpdateToastWindow() {
	if (!updateToastWindow || updateToastWindow.isDestroyed()) {
		return;
	}

	updateToastWindow.setBounds(getUpdateToastBounds(), false);
	updateToastWindow.moveTop();
}

function createUpdateToastWindow(onClosed: () => void): BrowserWindow {
	const initialBounds = getUpdateToastBounds();

	const win = createAppWindow(
		{
			width: initialBounds.width,
			height: initialBounds.height,
			x: initialBounds.x,
			y: initialBounds.y,
			frame: false,
			transparent: true,
			resizable: false,
			alwaysOnTop: true,
			skipTaskbar: true,
			hasShadow: false,
			show: false,
			focusable: true,
			backgroundColor: "#00000000",
		},
		{ backgroundThrottling: false },
	);

	win.setAlwaysOnTop(true, "status");

	win.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: true,
		// Keep Framelo a foreground application so macOS does not temporarily
		// remove its Dock icon while showing an overlay window.
		skipTransformProcessType: true,
	});
	updateToastWindow = win;

	win.on("closed", () => {
		if (updateToastWindow === win) {
			updateToastWindow = null;
		}
		onClosed();
	});

	void loadRendererWindow(win, { windowType: "update-toast" });

	return win;
}

export function getUpdateToastWindow(): BrowserWindow | null {
	return updateToastWindow && !updateToastWindow.isDestroyed() ? updateToastWindow : null;
}

/**
 * Destroy rather than hide: a hidden toast renderer (backgroundThrottling off) would keep
 * running. The toast is recreated on demand.
 */
function destroyUpdateToastWindow(): void {
	const win = updateToastWindow;
	updateToastWindow = null;
	if (win && !win.isDestroyed()) {
		win.destroy();
	}
}

/**
 * Shows the update toast in place of the HUD. `restoreHud` (hudOverlayWindow) brings the
 * HUD back once the toast goes.
 */
export function showUpdateToastWindow(restoreHud: () => void): BrowserWindow {
	const win = getUpdateToastWindow() ?? createUpdateToastWindow(restoreHud);
	const hud = getHudOverlayWindow();
	if (!win.isVisible()) {
		hudOverlay.hiddenForUpdateToast = Boolean(hud?.isVisible());
	}
	if (hud?.isVisible()) {
		hud.hide();
	}
	positionUpdateToastWindow();
	if (!win.isVisible()) {
		win.showInactive();
	}
	win.moveTop();

	return win;
}

export function hideUpdateToastWindow(restoreHud: () => void): void {
	destroyUpdateToastWindow();
	restoreHud();
}
