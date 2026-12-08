import type { BrowserWindow } from "electron";

/**
 * Where a finished (or recovered) recording opens: the editor that launched the HUD, reloaded,
 * else an editor already open without unsaved changes (`findIdleEditor`), reloaded the same way,
 * else a new one.
 */
export function createRecordingEditorNavigation(
	createEditor: () => void,
	findIdleEditor: () => BrowserWindow | null = () => null,
) {
	let returnWindow: BrowserWindow | null = null;
	return {
		setReturnWindow(window: BrowserWindow | null) {
			returnWindow = window;
		},
		open(reload = true) {
			// Opening Home (no reload) keeps the destination for the recording that follows.
			const target = returnWindow ?? (reload ? findIdleEditor() : null);
			if (reload) returnWindow = null;
			if (!target || target.isDestroyed()) {
				createEditor();
				return;
			}
			// Home flushed this editor's project before launching the HUD. Reload
			// from the finalized recording session, clearing the previous project UI.
			if (reload) target.reload();
			if (target.isMinimized()) target.restore();
			target.show();
			target.focus();
		},
	};
}
