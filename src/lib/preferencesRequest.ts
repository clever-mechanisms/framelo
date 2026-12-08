/**
 * Preferences live on the editor window's Home dashboard. Other windows (the recorder bar)
 * ask for them through shared localStorage, the same way they ask for Home.
 */
export const OPEN_PREFERENCES_STORAGE_KEY = "framelo.open-preferences";

/** Shows the editor window on its Preferences page. Safe to call from any app window. */
export function requestOpenPreferences(): void {
	try {
		localStorage.setItem(OPEN_PREFERENCES_STORAGE_KEY, String(Date.now()));
	} catch {
		// Without storage the editor still opens; it just lands on Home.
	}
	void window.electronAPI.showProjectDashboard();
}

/** Consumes a pending cross-window request. Returns true when there was one. */
export function takePreferencesRequest(): boolean {
	try {
		if (!localStorage.getItem(OPEN_PREFERENCES_STORAGE_KEY)) return false;
		localStorage.removeItem(OPEN_PREFERENCES_STORAGE_KEY);
		return true;
	} catch {
		return false;
	}
}

/** ⌘, */
export function isPreferencesShortcut(
	event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
): boolean {
	if (event.key !== "," || event.shiftKey || event.altKey) return false;
	return event.metaKey && !event.ctrlKey;
}
