import type { BrowserWindow } from "electron";

/** The recorder bar (HUD) window and whether it is recording, shared by the HUD modules. */
export const hudOverlay: {
	window: BrowserWindow | null;
	recordingActive: boolean;
	/** The update toast stands in for the HUD, which comes back when the toast goes. */
	hiddenForUpdateToast: boolean;
} = {
	window: null,
	recordingActive: false,
	hiddenForUpdateToast: false,
};

export function getHudOverlayWindow(): BrowserWindow | null {
	return hudOverlay.window && !hudOverlay.window.isDestroyed() ? hudOverlay.window : null;
}
