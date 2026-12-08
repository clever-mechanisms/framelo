import { useEffect, useMemo, useState } from "react";
import {
	GLOBAL_HOTKEY_ACTIONS,
	GLOBAL_HOTKEYS_CHANGED_EVENT,
	type GlobalHotkey,
} from "@/lib/globalHotkeys";
import {
	buildKeystrokeOverlayData,
	type KeystrokeOverlayData,
	type KeystrokeOverlaySettings,
} from "@/lib/keystrokeOverlay";
import type { KeystrokeEvent } from "@/lib/keystrokes";
import type { ClipRegion } from "@/lib/scene/model/clips";

const NO_HOTKEYS: GlobalHotkey[] = [];

type GlobalHotkeysState = Awaited<ReturnType<typeof window.electronAPI.getGlobalHotkeys>>;

/** The hotkeys set for each recording action, in action order. */
function registeredHotkeys(state: GlobalHotkeysState): GlobalHotkey[] {
	return GLOBAL_HOTKEY_ACTIONS.flatMap((action) => {
		const hotkey = state.hotkeys[action];
		return hotkey ? [hotkey] : [];
	});
}

function sameHotkeys(left: GlobalHotkey[], right: GlobalHotkey[]): boolean {
	return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * The system-wide recording shortcuts set in Preferences. Pressing one during a recording
 * records it as a keystroke, so the overlay leaves them out. Re-read when Preferences
 * changes them and when the window regains focus.
 */
function useRegisteredGlobalHotkeys(enabled: boolean): GlobalHotkey[] {
	const [hotkeys, setHotkeys] = useState<GlobalHotkey[]>(NO_HOTKEYS);

	useEffect(() => {
		if (!enabled || !window.electronAPI?.getGlobalHotkeys) return;
		let active = true;
		const apply = (state: GlobalHotkeysState) => {
			if (!active) return;
			const next = registeredHotkeys(state);
			setHotkeys((current) => (sameHotkeys(current, next) ? current : next));
		};
		const load = () => {
			window.electronAPI
				.getGlobalHotkeys()
				.then(apply)
				.catch((error) => console.warn("Unable to load global hotkeys:", error));
		};
		load();
		window.addEventListener(GLOBAL_HOTKEYS_CHANGED_EVENT, load);
		window.addEventListener("focus", load);
		return () => {
			active = false;
			window.removeEventListener(GLOBAL_HOTKEYS_CHANGED_EVENT, load);
			window.removeEventListener("focus", load);
		};
	}, [enabled]);

	return enabled ? hotkeys : NO_HOTKEYS;
}

/**
 * What the preview and the exporters draw for the keystroke overlay, or null when it is off
 * or nothing would show. Recomputed when the keys, the edit, the hotkeys or a setting change.
 */
export function useKeystrokeOverlay(
	events: readonly KeystrokeEvent[],
	clips: readonly ClipRegion[],
	settings: KeystrokeOverlaySettings,
): KeystrokeOverlayData | null {
	// Loaded while the overlay is off too, so turning it on never shows a hotkey first.
	const hotkeys = useRegisteredGlobalHotkeys(events.length > 0);
	return useMemo(
		() => buildKeystrokeOverlayData(events, { clips, settings, hotkeys }),
		[events, clips, settings, hotkeys],
	);
}
