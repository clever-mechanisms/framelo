import { useEffect, useRef } from "react";
import {
	isPreferencesShortcut,
	OPEN_PREFERENCES_STORAGE_KEY,
	takePreferencesRequest,
} from "@/lib/preferencesRequest";

/**
 * Opens Preferences from every entry point outside the dashboard: the app menu item,
 * ⌘, in the editor, and requests from other windows such as the recorder bar.
 * Cross-window requests wait until `ready` (the project has loaded), because loading the
 * initial project closes the dashboard.
 */
export function usePreferencesRequests(openPreferences: () => void, ready = true) {
	const open = useRef(openPreferences);
	useEffect(() => {
		open.current = openPreferences;
	}, [openPreferences]);

	useEffect(() => {
		if (!ready) return;
		const takeRequest = () => {
			if (takePreferencesRequest()) open.current();
		};
		const onStorage = (event: StorageEvent) => {
			if (event.key === OPEN_PREFERENCES_STORAGE_KEY) takeRequest();
		};
		takeRequest();
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, [ready]);

	useEffect(() => window.electronAPI.onMenuOpenPreferences(() => open.current()), []);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.repeat || !isPreferencesShortcut(event)) return;
			event.preventDefault();
			open.current();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);
}
