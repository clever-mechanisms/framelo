// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/hotkeys.rs
import {
	GLOBAL_HOTKEY_ACTIONS,
	type GlobalHotkeyAction,
	type GlobalHotkeys,
	type GlobalHotkeysState,
	toAccelerator,
} from "../src/lib/globalHotkeys";

/** The part of Electron's `globalShortcut` the registry uses. */
export interface GlobalShortcutApi {
	register(accelerator: string, callback: () => void): boolean;
	unregister(accelerator: string): void;
}

/**
 * Keeps Framelo's system-wide shortcuts registered. It only ever unregisters accelerators
 * it registered itself, and remembers which ones the OS refused (usually because another
 * app holds them) so Preferences can say so.
 */
export function createGlobalHotkeyRegistry({
	shortcuts,
	onAction,
}: {
	shortcuts: GlobalShortcutApi;
	onAction: (action: GlobalHotkeyAction) => void;
}) {
	let hotkeys: GlobalHotkeys = {};
	let suspended = false;
	let unavailable: GlobalHotkeyAction[] = [];
	const registered = new Set<string>();

	const unregisterAll = () => {
		for (const accelerator of registered) shortcuts.unregister(accelerator);
		registered.clear();
	};

	const registerAll = () => {
		unavailable = [];
		for (const action of GLOBAL_HOTKEY_ACTIONS) {
			const hotkey = hotkeys[action];
			if (!hotkey) continue;
			const accelerator = toAccelerator(hotkey);
			let ok = false;
			if (accelerator && !registered.has(accelerator)) {
				try {
					ok = shortcuts.register(accelerator, () => onAction(action));
				} catch (error) {
					console.warn(`[global-hotkeys] Could not register ${accelerator}:`, error);
				}
			}
			if (ok && accelerator) registered.add(accelerator);
			else unavailable.push(action);
		}
	};

	const getState = (): GlobalHotkeysState => ({
		hotkeys: { ...hotkeys },
		unavailable: [...unavailable],
	});

	return {
		/** Replaces every shortcut and returns which ones are now active. */
		apply(next: GlobalHotkeys): GlobalHotkeysState {
			hotkeys = { ...next };
			unregisterAll();
			if (!suspended) registerAll();
			return getState();
		},
		/**
		 * Releases the shortcuts while Preferences records a new one, so pressing a
		 * combination that's already set doesn't start or stop a recording.
		 */
		setSuspended(next: boolean) {
			if (next === suspended) return;
			suspended = next;
			unregisterAll();
			if (!suspended) registerAll();
		},
		getState,
		dispose() {
			unregisterAll();
		},
	};
}
