export const GLOBAL_HOTKEY_ACTIONS = [
	"toggleRecording",
	"togglePause",
	"restartRecording",
	"discardRecording",
] as const;

export type GlobalHotkeyAction = (typeof GLOBAL_HOTKEY_ACTIONS)[number];

/**
 * One key combination. `code` is `KeyboardEvent.code` ("KeyR", "Digit1", "F9"), so ⌥ or a
 * keyboard layout can't change which key it means. `meta` is ⌘.
 */
export interface GlobalHotkey {
	code: string;
	meta?: boolean;
	ctrl?: boolean;
	alt?: boolean;
	shift?: boolean;
}

/** Unset actions have no shortcut, which is the default for every action. */
export type GlobalHotkeys = Partial<Record<GlobalHotkeyAction, GlobalHotkey>>;

export interface GlobalHotkeysState {
	hotkeys: GlobalHotkeys;
	/** Actions whose shortcut could not be registered, usually because another app owns it. */
	unavailable: GlobalHotkeyAction[];
}

/** Why a shortcut can't be used. */
export type GlobalHotkeyProblem =
	| "unsupportedKey"
	| "needsModifier"
	| "reserved"
	| "duplicate"
	| "unavailable";
