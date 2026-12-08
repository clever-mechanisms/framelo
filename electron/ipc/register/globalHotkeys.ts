import { globalShortcut, type WebContents } from "electron";
import type { SetGlobalHotkeyResult } from "../../../shared/ipc/contract/settings";
import {
	findGlobalHotkeyConflict,
	GLOBAL_HOTKEY_ACTIONS,
	GLOBAL_HOTKEYS_SETTING_KEY,
	type GlobalHotkeyAction,
	type GlobalHotkeyProblem,
	type GlobalHotkeys,
	parseGlobalHotkey,
	sanitizeGlobalHotkeys,
	validateGlobalHotkey,
} from "../../../src/lib/globalHotkeys";
import { readAppSetting, writeAppSetting } from "../../appSettingsStore";
import { createGlobalHotkeyRegistry } from "../../globalHotkeys";
import * as ipc from "../../ipcCore/typedIpc";

function isGlobalHotkeyAction(value: unknown): value is GlobalHotkeyAction {
	return GLOBAL_HOTKEY_ACTIONS.includes(value as GlobalHotkeyAction);
}

type GlobalHotkeyChange =
	| { hotkeys: GlobalHotkeys }
	| { problem: GlobalHotkeyProblem; conflictWith?: GlobalHotkeyAction };

/** The shortcuts with `action` bound to `hotkey` (null clears it), or why `hotkey` is refused. */
function changeGlobalHotkey(
	hotkeys: GlobalHotkeys,
	action: GlobalHotkeyAction,
	hotkey: unknown,
): GlobalHotkeyChange {
	const next = { ...hotkeys };
	if (hotkey === null) {
		delete next[action];
		return { hotkeys: next };
	}
	const parsed = parseGlobalHotkey(hotkey);
	if (!parsed) return { problem: "unsupportedKey" };
	const problem = validateGlobalHotkey(parsed);
	if (problem) return { problem };
	const conflictWith = findGlobalHotkeyConflict(next, action, parsed);
	if (conflictWith) return { problem: "duplicate", conflictWith };
	next[action] = parsed;
	return { hotkeys: next };
}

/**
 * Loads the saved recording shortcuts, registers them system-wide and serves Preferences.
 * Returns a dispose function for app quit.
 */
export function registerGlobalHotkeyHandlers(onAction: (action: GlobalHotkeyAction) => void) {
	const registry = createGlobalHotkeyRegistry({ shortcuts: globalShortcut, onAction });
	registry.apply(sanitizeGlobalHotkeys(readAppSetting(GLOBAL_HOTKEYS_SETTING_KEY)));

	ipc.handle("get-global-hotkeys", () => registry.getState());

	ipc.handle(
		"set-global-hotkey",
		(_event, action: unknown, hotkey: unknown): SetGlobalHotkeyResult => {
			const current = registry.getState();
			if (!isGlobalHotkeyAction(action)) {
				return { success: false, state: current, problem: "unsupportedKey" };
			}
			const change = changeGlobalHotkey(current.hotkeys, action, hotkey);
			if ("problem" in change) {
				return { success: false, state: current, ...change };
			}
			const state = registry.apply(change.hotkeys);
			if (hotkey !== null && state.unavailable.includes(action)) {
				// Another app owns it: keep the previous shortcut rather than saving a dead one.
				return {
					success: false,
					state: registry.apply(current.hotkeys),
					problem: "unavailable",
				};
			}
			writeAppSetting(GLOBAL_HOTKEYS_SETTING_KEY, state.hotkeys);
			return { success: true, state };
		},
	);

	// One window at a time records a shortcut; a closed window must not leave them released.
	let suspendedBy: WebContents | null = null;
	const resume = () => {
		suspendedBy = null;
		registry.setSuspended(false);
	};
	ipc.handle("set-global-hotkeys-suspended", (event, suspended: unknown) => {
		if (suspended === true) {
			if (suspendedBy !== event.sender) {
				suspendedBy?.removeListener("destroyed", resume);
				suspendedBy = event.sender;
				event.sender.once("destroyed", resume);
			}
			registry.setSuspended(true);
		} else if (suspendedBy === event.sender) {
			event.sender.removeListener("destroyed", resume);
			resume();
		}
	});

	return () => registry.dispose();
}
