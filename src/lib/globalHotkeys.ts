// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/hotkeys.rs
/**
 * System-wide recording shortcuts. They work while Framelo isn't the frontmost app, so the
 * main process registers them with Electron's `globalShortcut` and forwards each press to
 * the recorder bar, which runs the same action as its buttons.
 */

import {
	GLOBAL_HOTKEY_ACTIONS,
	type GlobalHotkey,
	type GlobalHotkeyAction,
	type GlobalHotkeyProblem,
	type GlobalHotkeys,
	type GlobalHotkeysState,
} from "../../shared/domain/globalHotkeys";

export { GLOBAL_HOTKEY_ACTIONS };
export type {
	GlobalHotkey,
	GlobalHotkeyAction,
	GlobalHotkeyProblem,
	GlobalHotkeys,
	GlobalHotkeysState,
};

export const GLOBAL_HOTKEYS_SETTING_KEY = "framelo.globalHotkeys";

/** Window event Preferences sends after the shortcuts change (the keystroke overlay hides them). */
export const GLOBAL_HOTKEYS_CHANGED_EVENT = "framelo:global-hotkeys-changed";

/** English fallbacks for the translated labels under `settings.preferences.shortcuts.global`. */
export const GLOBAL_HOTKEY_LABELS: Record<GlobalHotkeyAction, string> = {
	toggleRecording: "Start / stop recording",
	togglePause: "Pause / resume recording",
	restartRecording: "Restart recording",
	discardRecording: "Discard recording",
};

const NAMED_KEYS: Record<string, string> = {
	Space: "Space",
	Enter: "Return",
	Tab: "Tab",
	Backspace: "Backspace",
	Delete: "Delete",
	Insert: "Insert",
	Home: "Home",
	End: "End",
	PageUp: "PageUp",
	PageDown: "PageDown",
	ArrowUp: "Up",
	ArrowDown: "Down",
	ArrowLeft: "Left",
	ArrowRight: "Right",
	Minus: "-",
	Equal: "=",
	BracketLeft: "[",
	BracketRight: "]",
	Backslash: "\\",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backquote: "`",
};

/** The Electron accelerator name of a `KeyboardEvent.code`, or null for keys we don't bind. */
export function acceleratorKeyForCode(code: string): string | null {
	const letter = /^Key([A-Z])$/.exec(code);
	if (letter) return letter[1];
	const digit = /^Digit(\d)$/.exec(code);
	if (digit) return digit[1];
	const numpad = /^Numpad(\d)$/.exec(code);
	if (numpad) return `num${numpad[1]}`;
	const fn = /^F([1-9]|1\d|2[0-4])$/.exec(code);
	if (fn) return `F${fn[1]}`;
	return NAMED_KEYS[code] ?? null;
}

function functionKeyNumber(code: string): number | null {
	const fn = /^F(\d+)$/.exec(code);
	return fn ? Number(fn[1]) : null;
}

/** The hotkey as an Electron accelerator, e.g. "Command+Shift+R", or null when unsupported. */
export function toAccelerator(hotkey: GlobalHotkey): string | null {
	const key = acceleratorKeyForCode(hotkey.code);
	if (!key) return null;
	const parts: string[] = [];
	if (hotkey.meta) parts.push("Command");
	if (hotkey.ctrl) parts.push("Control");
	if (hotkey.alt) parts.push("Alt");
	if (hotkey.shift) parts.push("Shift");
	parts.push(key);
	return parts.join("+");
}

/**
 * Combinations the OS or nearly every app already uses. Taking one system-wide would break
 * it everywhere, and macOS often lets the registration succeed anyway.
 */
const RESERVED_ACCELERATORS = new Set([
	"Command+Shift+3",
	"Command+Shift+4",
	"Command+Shift+5",
	"Command+Shift+6",
	"Command+Control+Q",
	"Command+Shift+Q",
	"Command+Control+Space",
	"Command+Alt+D",
	"Command+Control+F",
]);

/**
 * Null when the hotkey is safe to register. Bare F13-F24 are fine, F1-F12 need a modifier,
 * and every other key needs ⌘/⌃ plus a second modifier so the shortcut can't replace typing
 * or an app's own ⌘+key command.
 */
export function validateGlobalHotkey(hotkey: GlobalHotkey): GlobalHotkeyProblem | null {
	const accelerator = toAccelerator(hotkey);
	if (!accelerator) return "unsupportedKey";
	const modifiers = [hotkey.meta, hotkey.ctrl, hotkey.alt, hotkey.shift].filter(Boolean).length;
	const fn = functionKeyNumber(hotkey.code);
	if (fn !== null) {
		if (fn <= 12 && modifiers === 0) return "needsModifier";
	} else if (!(hotkey.meta || hotkey.ctrl) || modifiers < 2) {
		return "needsModifier";
	}
	return RESERVED_ACCELERATORS.has(accelerator) ? "reserved" : null;
}

function globalHotkeysEqual(a: GlobalHotkey, b: GlobalHotkey): boolean {
	return (
		a.code === b.code &&
		!!a.meta === !!b.meta &&
		!!a.ctrl === !!b.ctrl &&
		!!a.alt === !!b.alt &&
		!!a.shift === !!b.shift
	);
}

/** Another action that already uses this hotkey, if any. */
export function findGlobalHotkeyConflict(
	hotkeys: GlobalHotkeys,
	action: GlobalHotkeyAction,
	hotkey: GlobalHotkey,
): GlobalHotkeyAction | null {
	for (const other of GLOBAL_HOTKEY_ACTIONS) {
		const existing = hotkeys[other];
		if (other !== action && existing && globalHotkeysEqual(existing, hotkey)) return other;
	}
	return null;
}

/** A hotkey from untrusted JSON or IPC, or null when it isn't one. */
export function parseGlobalHotkey(value: unknown): GlobalHotkey | null {
	if (!value || typeof value !== "object") return null;
	const raw = value as Record<string, unknown>;
	if (typeof raw.code !== "string") return null;
	const hotkey: GlobalHotkey = { code: raw.code };
	for (const modifier of ["meta", "ctrl", "alt", "shift"] as const) {
		if (raw[modifier] === true) hotkey[modifier] = true;
	}
	return hotkey;
}

/** Saved hotkeys, keeping only valid, non-duplicate entries. */
export function sanitizeGlobalHotkeys(value: unknown): GlobalHotkeys {
	const result: GlobalHotkeys = {};
	if (!value || typeof value !== "object" || Array.isArray(value)) return result;
	const raw = value as Record<string, unknown>;
	for (const action of GLOBAL_HOTKEY_ACTIONS) {
		const hotkey = parseGlobalHotkey(raw[action]);
		if (!hotkey || validateGlobalHotkey(hotkey)) continue;
		if (findGlobalHotkeyConflict(result, action, hotkey)) continue;
		result[action] = hotkey;
	}
	return result;
}

const MODIFIER_CODES = new Set([
	"MetaLeft",
	"MetaRight",
	"ControlLeft",
	"ControlRight",
	"AltLeft",
	"AltRight",
	"ShiftLeft",
	"ShiftRight",
	"CapsLock",
	"Fn",
]);

/** The hotkey a key press describes, or null while only modifiers are held. */
export function hotkeyFromKeyboardEvent(
	event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): GlobalHotkey | null {
	if (!event.code || MODIFIER_CODES.has(event.code)) return null;
	return {
		code: event.code,
		...(event.metaKey ? { meta: true } : {}),
		...(event.ctrlKey ? { ctrl: true } : {}),
		...(event.altKey ? { alt: true } : {}),
		...(event.shiftKey ? { shift: true } : {}),
	};
}

const KEY_SYMBOLS: Record<string, string> = {
	Return: "↩",
	Backspace: "⌫",
	Delete: "Del",
	Up: "↑",
	Down: "↓",
	Left: "←",
	Right: "→",
};

/**
 * "⌃⌥⇧⌘R" (Apple's modifier order), joined like the editor shortcuts. `spaceName` is the
 * translated "Space".
 */
export function formatGlobalHotkey(hotkey: GlobalHotkey, spaceName = "Space"): string {
	const parts: string[] = [];
	if (hotkey.ctrl) parts.push("⌃");
	if (hotkey.alt) parts.push("⌥");
	if (hotkey.shift) parts.push("⇧");
	if (hotkey.meta) parts.push("⌘");
	const key = acceleratorKeyForCode(hotkey.code) ?? hotkey.code;
	const name = key === "Space" ? spaceName : (KEY_SYMBOLS[key] ?? key.replace(/^num/, "Num "));
	// Like the editor shortcuts (`formatBinding`): symbols run together, a space before a word.
	const modifiers = parts.join("");
	return modifiers && [...name].length > 1 ? `${modifiers} ${name}` : `${modifiers}${name}`;
}

/** What the main process does with a press, given where the recorder bar is. */
export type GlobalHotkeyDispatch = "send" | "showAndSend" | "show" | "ignore";

export function resolveGlobalHotkeyDispatch(
	action: GlobalHotkeyAction,
	state: { hudExists: boolean; hudVisible: boolean; recording: boolean },
): GlobalHotkeyDispatch {
	// The recorder bar owns the recording, so a running one always gets the press.
	if (state.recording) return state.hudExists ? "send" : "ignore";
	// Nothing to pause, restart or discard.
	if (action !== "toggleRecording") return "ignore";
	if (!state.hudExists) return "show";
	return state.hudVisible ? "send" : "showAndSend";
}

/** The recorder bar action a press runs, matching what its buttons allow right now. */
export type RecorderHotkeyCommand =
	| "start"
	| "stop"
	| "pickSource"
	| "pause"
	| "resume"
	| "restart"
	| "discard";

export function resolveRecorderHotkeyCommand(
	action: GlobalHotkeyAction,
	state: {
		recording: boolean;
		paused: boolean;
		finalizing: boolean;
		starting: boolean;
		countdownActive: boolean;
		hasSelectedSource: boolean;
		/** The Record button is disabled while the source loads or the picker is open. */
		sourceBusy: boolean;
	},
): RecorderHotkeyCommand | null {
	if (state.finalizing || state.starting || state.countdownActive) return null;
	if (!state.recording) {
		if (action !== "toggleRecording" || state.sourceBusy) return null;
		return state.hasSelectedSource ? "start" : "pickSource";
	}
	switch (action) {
		case "toggleRecording":
			return "stop";
		case "togglePause":
			return state.paused ? "resume" : "pause";
		case "restartRecording":
			return "restart";
		case "discardRecording":
			return "discard";
	}
}
