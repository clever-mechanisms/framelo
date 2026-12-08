/*
 * Keystroke telemetry: the keys pressed during a recording, saved next to the video so the
 * editor can show them later (a keystroke overlay). Recording is opt-in (Preferences >
 * Recording > "Record keystrokes", off by default) and happens in the main process; this
 * module holds the shared data model, so it must stay free of Node and DOM APIs.
 *
 * File: `<video>.keystrokes.json`, next to `<video>.cursor.json`. Format, version 1:
 *
 *   {
 *     "version": 1,
 *     "platform": "darwin",
 *     "events": [
 *       { "timeMs": 1520, "type": "down", "code": "KeyA", "key": "a", "modifiers": ["shift"] },
 *       { "timeMs": 1610, "type": "up", "code": "KeyA", "key": "a", "modifiers": [] }
 *     ]
 *   }
 *
 * - `timeMs`: milliseconds since recording start on the cursor telemetry clock (pauses
 *   excluded), so key events line up with cursor samples and clicks.
 * - `type`: "down" on press, "up" on release. Auto-repeat presses are not recorded, and a
 *   release is only recorded after its press. A key still held when the recording stops or
 *   pauses has no "up"; nothing is recorded while the recording is paused.
 * - `code`: the physical key as a `KeyboardEvent.code` name ("KeyA", "Digit1", "ShiftLeft",
 *   "ArrowUp", ...), or "Unidentified".
 * - `key`: a label for the unshifted key on a US layout, following `KeyboardEvent.key` names
 *   ("a", "1", " ", "Enter", "Shift", "ArrowUp", ...). It does not follow the user's layout.
 * - `modifiers`: the modifier keys held at the time of the event, as reported by the OS, in
 *   the order shift, ctrl, alt, meta (meta is Command).
 * - `rawCode` (optional): the macOS virtual key code, kept for keys without a `code` mapping.
 *
 * Readers must ignore unknown fields; a format change that breaks readers bumps `version`.
 * Nothing is recorded while secure input is on (password fields, secure terminals).
 */

import type { KeystrokeEvent, KeystrokeModifier } from "../../shared/domain/keystrokes";

export const KEYSTROKE_TELEMETRY_VERSION = 1;
export const MAX_KEYSTROKE_EVENTS = 200_000;
/** App setting (main-process settings store) that turns keystroke recording on. */
export const RECORD_KEYSTROKES_SETTING = "framelo.recording.record-keystrokes";

/** The keystroke file saved next to a recording. */
export function getKeystrokesPathForVideo(videoPath: string) {
	return `${videoPath}.keystrokes.json`;
}

export type { KeystrokeEvent, KeystrokeModifier };

const MODIFIER_ORDER: readonly KeystrokeModifier[] = ["shift", "ctrl", "alt", "meta"];

export function sortModifiers(modifiers: Iterable<KeystrokeModifier>): KeystrokeModifier[] {
	const set = new Set(modifiers);
	return MODIFIER_ORDER.filter((modifier) => set.has(modifier));
}

const MODIFIER_FOR_CODE: Record<string, KeystrokeModifier> = {
	ShiftLeft: "shift",
	ShiftRight: "shift",
	ControlLeft: "ctrl",
	ControlRight: "ctrl",
	AltLeft: "alt",
	AltRight: "alt",
	MetaLeft: "meta",
	MetaRight: "meta",
};

/** The modifier a key code stands for, or null when it is not a modifier key. */
export function modifierForCode(code: string): KeystrokeModifier | null {
	return MODIFIER_FOR_CODE[code] ?? null;
}

const CODE_LABELS: Record<string, string> = {
	Backquote: "`",
	Minus: "-",
	Equal: "=",
	BracketLeft: "[",
	BracketRight: "]",
	Backslash: "\\",
	IntlBackslash: "\\",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Space: " ",
	NumpadAdd: "+",
	NumpadSubtract: "-",
	NumpadMultiply: "*",
	NumpadDivide: "/",
	NumpadDecimal: ".",
	NumpadComma: ",",
	NumpadEqual: "=",
	NumpadEnter: "Enter",
	ShiftLeft: "Shift",
	ShiftRight: "Shift",
	ControlLeft: "Control",
	ControlRight: "Control",
	AltLeft: "Alt",
	AltRight: "Alt",
	MetaLeft: "Meta",
	MetaRight: "Meta",
};

/** `KeyboardEvent.key`-style label for the unshifted key on a US layout. */
export function keyLabelForCode(code: string): string {
	const label = CODE_LABELS[code];
	if (label !== undefined) return label;
	const letter = /^Key([A-Z])$/.exec(code);
	if (letter) return letter[1].toLowerCase();
	const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
	if (digit) return digit[1];
	return code;
}

const SHIFTED_LABELS: Record<string, string> = {
	"`": "~",
	"1": "!",
	"2": "@",
	"3": "#",
	"4": "$",
	"5": "%",
	"6": "^",
	"7": "&",
	"8": "*",
	"9": "(",
	"0": ")",
	"-": "_",
	"=": "+",
	"[": "{",
	"]": "}",
	"\\": "|",
	";": ":",
	"'": '"',
	",": "<",
	".": ">",
	"/": "?",
};

function isKeystrokeModifier(value: unknown): value is KeystrokeModifier {
	return value === "shift" || value === "ctrl" || value === "alt" || value === "meta";
}

/** The raw event list: a bare array, or the `events` array of a `{ events }` wrapper. */
function readKeystrokeEventList(raw: unknown): unknown[] {
	if (Array.isArray(raw)) return raw;
	const events = (raw as { events?: unknown } | null | undefined)?.events;
	return Array.isArray(events) ? events : [];
}

/** One validated event, or null when `item` is not a usable key event. */
function normalizeKeystrokeEvent(item: unknown): KeystrokeEvent | null {
	if (!item || typeof item !== "object") return null;
	const event = item as Partial<KeystrokeEvent>;
	if (event.type !== "down" && event.type !== "up") return null;
	if (typeof event.code !== "string" || event.code.length === 0) return null;
	if (typeof event.timeMs !== "number" || !Number.isFinite(event.timeMs)) return null;
	const normalized: KeystrokeEvent = {
		timeMs: Math.max(0, event.timeMs),
		type: event.type,
		code: event.code,
		key:
			typeof event.key === "string" && event.key.length > 0
				? event.key
				: keyLabelForCode(event.code),
		modifiers: Array.isArray(event.modifiers)
			? sortModifiers(event.modifiers.filter(isKeystrokeModifier))
			: [],
	};
	if (typeof event.rawCode === "number" && Number.isFinite(event.rawCode)) {
		normalized.rawCode = event.rawCode;
	}
	return normalized;
}

/** Validates and orders keystroke events read from disk or received over IPC. */
export function normalizeKeystrokeEvents(raw: unknown): KeystrokeEvent[] {
	const events: KeystrokeEvent[] = [];
	for (const item of readKeystrokeEventList(raw).slice(0, MAX_KEYSTROKE_EVENTS)) {
		const normalized = normalizeKeystrokeEvent(item);
		if (normalized) events.push(normalized);
	}

	// Array.prototype.sort is stable, so same-time events keep their recorded order.
	return events.sort((a, b) => a.timeMs - b.timeMs);
}

export interface KeystrokeGroup {
	startMs: number;
	endMs: number;
	text: string;
	keys: { code: string; offsetMs: number }[];
}

export interface KeystrokeGroupingOptions {
	/** Presses closer together than this join the same group. */
	groupingThresholdMs?: number;
	/** How long a group stays visible after its last key. */
	lingerMs?: number;
	/** Show shortcuts such as ⌘K (presses with Control, Alt or Meta held). */
	showShortcuts?: boolean;
	/** Show keys such as Enter, Tab and arrows as symbols. */
	showSpecialKeys?: boolean;
}

const SPECIAL_KEY_SYMBOLS: Record<string, string> = {
	Enter: "⏎",
	NumpadEnter: "⏎",
	Tab: "⇥",
	Backspace: "⌫",
	Delete: "⌦",
	Escape: "⎋",
	ArrowUp: "↑",
	ArrowDown: "↓",
	ArrowLeft: "←",
	ArrowRight: "→",
	Home: "⇱",
	End: "⇲",
	PageUp: "⇞",
	PageDown: "⇟",
};

const SHORTCUT_PREFIX: [KeystrokeModifier, string][] = [
	["meta", "⌘"],
	["ctrl", "⌃"],
	["alt", "⌥"],
	["shift", "⇧"],
];

function printableLabel(event: KeystrokeEvent): string | null {
	const label = event.key;
	if (label.length !== 1) return null;
	if (!event.modifiers.includes("shift")) return label;
	if (/^[a-z]$/.test(label)) return label.toUpperCase();
	return SHIFTED_LABELS[label] ?? label;
}

/**
 * Groups key presses into what a keystroke overlay shows: typed words (special keys such
 * as ⏎ and arrows join them as symbols) and shortcuts. Space ends a word; Backspace
 * removes the last symbol.
 */
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/project/src/keyboard.rs
// (group_key_events). Framelo applies Shift to the typed character instead of starting a
// "⇧" group, shows modifier keys only as part of a shortcut (Alt counts as a shortcut
// modifier, and shortcuts are dropped rather than typed when hidden), shows the typing
// group before a shortcut instead of discarding it, and lets Backspace erase even when
// special keys are hidden.
export function groupKeystrokes(
	events: readonly KeystrokeEvent[],
	options: KeystrokeGroupingOptions = {},
): KeystrokeGroup[] {
	const builder = new KeystrokeGroupBuilder(options);
	for (const event of events) {
		if (event.type !== "down" || modifierForCode(event.code)) continue;
		builder.addKeyDown(event);
	}
	return builder.finish();
}

function isShortcutModifier(modifier: KeystrokeModifier): boolean {
	return modifier === "ctrl" || modifier === "alt" || modifier === "meta";
}

/** `⌘⇧K`-style text for a press with Control, Alt or Meta held. */
function shortcutText(event: KeystrokeEvent): string {
	const prefix = SHORTCUT_PREFIX.filter(([modifier]) => event.modifiers.includes(modifier))
		.map(([, symbol]) => symbol)
		.join("");
	const keyText =
		SPECIAL_KEY_SYMBOLS[event.code] ?? (event.code === "Space" ? "␣" : event.key.toUpperCase());
	return `${prefix}${keyText}`;
}

/** The grouping state of `groupKeystrokes`: the open typing group and the last key time. */
class KeystrokeGroupBuilder {
	private readonly thresholdMs: number;
	private readonly lingerMs: number;
	private readonly showShortcuts: boolean;
	private readonly showSpecialKeys: boolean;
	private readonly groups: KeystrokeGroup[] = [];
	private current: KeystrokeGroup | null = null;
	private lastKeyMs = Number.NEGATIVE_INFINITY;

	constructor(options: KeystrokeGroupingOptions) {
		this.thresholdMs = options.groupingThresholdMs ?? 500;
		this.lingerMs = options.lingerMs ?? 800;
		this.showShortcuts = options.showShortcuts ?? true;
		this.showSpecialKeys = options.showSpecialKeys ?? true;
	}

	/** A non-modifier key press, in time order. */
	addKeyDown(event: KeystrokeEvent): void {
		if (event.modifiers.some(isShortcutModifier)) {
			if (this.showShortcuts) this.single(event, shortcutText(event));
			return;
		}
		if (event.code === "Space") {
			this.addSpace(event);
			return;
		}
		if (event.code === "Backspace" && this.current !== null) {
			this.erase(this.current, event);
			return;
		}
		this.addTyped(event);
	}

	finish(): KeystrokeGroup[] {
		this.flush();
		return this.groups;
	}

	private flush(): void {
		const current = this.current;
		if (current && current.text.length > 0) {
			current.endMs = this.lastKeyMs + this.lingerMs;
			this.groups.push(current);
		}
		this.current = null;
	}

	private single(event: KeystrokeEvent, text: string): void {
		this.flush();
		this.groups.push({
			startMs: event.timeMs,
			endMs: event.timeMs + this.lingerMs,
			text,
			keys: [{ code: event.code, offsetMs: 0 }],
		});
		this.lastKeyMs = event.timeMs;
	}

	private addSpace(event: KeystrokeEvent): void {
		// Space after typing ends the word and keeps it on screen a little longer; a
		// lone Space (nothing pressed for a while) shows as ␣.
		const typing = this.current !== null && event.timeMs - this.lastKeyMs <= this.thresholdMs;
		if (typing) this.lastKeyMs = event.timeMs;
		this.flush();
		if (!typing && event.timeMs - this.lastKeyMs > this.thresholdMs) this.single(event, "␣");
		this.lastKeyMs = event.timeMs;
	}

	private erase(group: KeystrokeGroup, event: KeystrokeEvent): void {
		group.text = Array.from(group.text).slice(0, -1).join("");
		group.keys.pop();
		this.lastKeyMs = event.timeMs;
		if (group.text.length === 0) this.current = null;
	}

	private addTyped(event: KeystrokeEvent): void {
		const special = SPECIAL_KEY_SYMBOLS[event.code];
		if (special && !this.showSpecialKeys) return;
		const label = special ?? printableLabel(event);
		if (label === null) return;

		if (this.current !== null && event.timeMs - this.lastKeyMs > this.thresholdMs) this.flush();
		this.current ??= { startMs: event.timeMs, endMs: event.timeMs, text: "", keys: [] };
		const group = this.current;
		group.text += label;
		group.keys.push({ code: event.code, offsetMs: event.timeMs - group.startMs });
		this.lastKeyMs = event.timeMs;
	}
}
