import fs from "node:fs/promises";
import {
	getKeystrokesPathForVideo,
	KEYSTROKE_TELEMETRY_VERSION,
	type KeystrokeEvent,
	type KeystrokeModifier,
	keyLabelForCode,
	MAX_KEYSTROKE_EVENTS,
	normalizeKeystrokeEvents,
	sortModifiers,
} from "../../../src/lib/keystrokes";

// Keystroke capture for the opt-in "Record keystrokes" preference. Key events arrive from the
// native cursor monitor (KEY: lines), are timestamped on the cursor telemetry clock by the
// caller, and are saved next to the cursor telemetry as `<video>.keystrokes.json`. The file
// format is documented in src/lib/keystrokes.ts.

export type KeyTransition = {
	type: "down" | "up";
	code: string;
	modifiers: KeystrokeModifier[];
	rawCode?: number;
};

let keystrokeCaptureEnabled = false;
let activeKeystrokes: KeystrokeEvent[] = [];
let pendingKeystrokes: KeystrokeEvent[] = [];
// Physically held keys, so auto-repeat presses are dropped, and the subset whose press was
// recorded, so a release is only recorded after its press.
const heldKeys = new Set<string>();
const recordedHeldKeys = new Set<string>();

/** Starts a recording's keystroke log; nothing is recorded unless `enabled`. */
export function startKeystrokeCapture(enabled: boolean) {
	keystrokeCaptureEnabled = enabled;
	activeKeystrokes = [];
	pendingKeystrokes = [];
	resetHeldKeystrokes();
}

export function stopKeystrokeCapture() {
	keystrokeCaptureEnabled = false;
	resetHeldKeystrokes();
}

/** Forgets held keys, e.g. when macOS secure input hides the releases that would follow. */
function resetHeldKeystrokes() {
	heldKeys.clear();
	recordedHeldKeys.clear();
}

export function isKeystrokeCaptureEnabled() {
	return keystrokeCaptureEnabled;
}

export function getActiveKeystrokes(): readonly KeystrokeEvent[] {
	return activeKeystrokes;
}

function keyIdentity(key: { code: string; rawCode?: number }) {
	return key.code === "Unidentified" ? `raw:${key.rawCode ?? -1}` : key.code;
}

/**
 * Tracks a key transition and records it at `timeMs`, or only tracks it when `timeMs` is
 * null (capture paused). Returns whether an event was recorded.
 */
export function recordKeystroke(transition: KeyTransition, timeMs: number | null): boolean {
	if (!keystrokeCaptureEnabled) {
		return false;
	}

	const identity = keyIdentity(transition);
	if (transition.type === "down") {
		if (heldKeys.has(identity)) {
			return false;
		}
		heldKeys.add(identity);
	} else {
		heldKeys.delete(identity);
		if (!recordedHeldKeys.delete(identity)) {
			return false;
		}
	}

	if (timeMs === null || activeKeystrokes.length >= MAX_KEYSTROKE_EVENTS) {
		return false;
	}

	if (transition.type === "down") {
		recordedHeldKeys.add(identity);
	}

	const event: KeystrokeEvent = {
		timeMs: Math.max(0, timeMs),
		type: transition.type,
		code: transition.code,
		key: keyLabelForCode(transition.code),
		modifiers: sortModifiers(transition.modifiers),
	};
	if (typeof transition.rawCode === "number") {
		event.rawCode = transition.rawCode;
	}
	activeKeystrokes.push(event);
	return true;
}

/** Drops events after a pause boundary, matching pauseCursorCaptureAtBoundary. */
export function trimKeystrokesAfter(elapsedMs: number) {
	activeKeystrokes = activeKeystrokes.filter((event) => {
		if (event.timeMs <= elapsedMs) {
			return true;
		}
		// The press is gone, so its release must not be recorded on its own either.
		if (event.type === "down") {
			recordedHeldKeys.delete(keyIdentity(event));
		}
		return false;
	});
}

export function snapshotKeystrokesForPersistence() {
	if (activeKeystrokes.length === 0) {
		return;
	}

	pendingKeystrokes = [...pendingKeystrokes, ...activeKeystrokes];
	activeKeystrokes = [];
}

export async function persistPendingKeystrokes(videoPath: string) {
	const events = pendingKeystrokes;
	pendingKeystrokes = [];
	if (events.length > 0) {
		await writeKeystrokeTelemetry(videoPath, events);
	}
}

export async function writeKeystrokeTelemetry(
	videoPath: string,
	events: unknown,
	platform: string = process.platform,
) {
	const keystrokesPath = getKeystrokesPathForVideo(videoPath);
	const normalized = normalizeKeystrokeEvents(events);

	if (normalized.length === 0) {
		await fs.rm(keystrokesPath, { force: true });
	} else {
		await fs.writeFile(
			keystrokesPath,
			JSON.stringify({ version: KEYSTROKE_TELEMETRY_VERSION, platform, events: normalized }),
			"utf-8",
		);
	}
	return normalized;
}

/** The recording's keystrokes, or none when it has no keystroke file. */
export async function readKeystrokeTelemetry(videoPath: string): Promise<KeystrokeEvent[]> {
	try {
		const content = await fs.readFile(getKeystrokesPathForVideo(videoPath), "utf-8");
		const parsed: unknown = JSON.parse(content.replace(/^\uFEFF/, ""));
		const version = (parsed as { version?: unknown } | null)?.version;
		// A newer, incompatible format: show nothing rather than misread it.
		if (typeof version === "number" && version > KEYSTROKE_TELEMETRY_VERSION) {
			return [];
		}
		return normalizeKeystrokeEvents(parsed);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return [];
		}
		throw error;
	}
}

// macOS virtual key codes (Carbon kVK_*) to KeyboardEvent.code, following Chromium's table.
const MAC_KEY_CODES: Record<number, string> = {
	0: "KeyA",
	1: "KeyS",
	2: "KeyD",
	3: "KeyF",
	4: "KeyH",
	5: "KeyG",
	6: "KeyZ",
	7: "KeyX",
	8: "KeyC",
	9: "KeyV",
	10: "IntlBackslash",
	11: "KeyB",
	12: "KeyQ",
	13: "KeyW",
	14: "KeyE",
	15: "KeyR",
	16: "KeyY",
	17: "KeyT",
	18: "Digit1",
	19: "Digit2",
	20: "Digit3",
	21: "Digit4",
	22: "Digit6",
	23: "Digit5",
	24: "Equal",
	25: "Digit9",
	26: "Digit7",
	27: "Minus",
	28: "Digit8",
	29: "Digit0",
	30: "BracketRight",
	31: "KeyO",
	32: "KeyU",
	33: "BracketLeft",
	34: "KeyI",
	35: "KeyP",
	36: "Enter",
	37: "KeyL",
	38: "KeyJ",
	39: "Quote",
	40: "KeyK",
	41: "Semicolon",
	42: "Backslash",
	43: "Comma",
	44: "Slash",
	45: "KeyN",
	46: "KeyM",
	47: "Period",
	48: "Tab",
	49: "Space",
	50: "Backquote",
	51: "Backspace",
	53: "Escape",
	54: "MetaRight",
	55: "MetaLeft",
	56: "ShiftLeft",
	57: "CapsLock",
	58: "AltLeft",
	59: "ControlLeft",
	60: "ShiftRight",
	61: "AltRight",
	62: "ControlRight",
	63: "Fn",
	64: "F17",
	65: "NumpadDecimal",
	67: "NumpadMultiply",
	69: "NumpadAdd",
	71: "NumLock",
	72: "AudioVolumeUp",
	73: "AudioVolumeDown",
	74: "AudioVolumeMute",
	75: "NumpadDivide",
	76: "NumpadEnter",
	78: "NumpadSubtract",
	79: "F18",
	80: "F19",
	81: "NumpadEqual",
	82: "Numpad0",
	83: "Numpad1",
	84: "Numpad2",
	85: "Numpad3",
	86: "Numpad4",
	87: "Numpad5",
	88: "Numpad6",
	89: "Numpad7",
	90: "F20",
	91: "Numpad8",
	92: "Numpad9",
	93: "IntlYen",
	94: "IntlRo",
	95: "NumpadComma",
	96: "F5",
	97: "F6",
	98: "F7",
	99: "F3",
	100: "F8",
	101: "F9",
	102: "Lang2",
	103: "F11",
	104: "Lang1",
	105: "F13",
	106: "F16",
	107: "F14",
	109: "F10",
	110: "ContextMenu",
	111: "F12",
	113: "F15",
	114: "Insert",
	115: "Home",
	116: "PageUp",
	117: "Delete",
	118: "F4",
	119: "End",
	120: "F2",
	121: "PageDown",
	122: "F1",
	123: "ArrowLeft",
	124: "ArrowRight",
	125: "ArrowDown",
	126: "ArrowUp",
};

// CGEventFlags: device-independent modifier masks and the device-dependent (left/right) bits
// from IOLLEvent.h (NX_DEVICE*KEYMASK).
const MAC_FLAG_SHIFT = 0x20000;
const MAC_FLAG_CONTROL = 0x40000;
const MAC_FLAG_ALTERNATE = 0x80000;
const MAC_FLAG_COMMAND = 0x100000;
const MAC_FLAG_FN = 0x800000;
const MAC_DEVICE_MODIFIER_BITS = 0x207f;
const MAC_MODIFIER_KEY_FLAGS: Record<number, { device: number; generic: number }> = {
	56: { device: 0x2, generic: MAC_FLAG_SHIFT },
	60: { device: 0x4, generic: MAC_FLAG_SHIFT },
	59: { device: 0x1, generic: MAC_FLAG_CONTROL },
	62: { device: 0x2000, generic: MAC_FLAG_CONTROL },
	58: { device: 0x20, generic: MAC_FLAG_ALTERNATE },
	61: { device: 0x40, generic: MAC_FLAG_ALTERNATE },
	55: { device: 0x8, generic: MAC_FLAG_COMMAND },
	54: { device: 0x10, generic: MAC_FLAG_COMMAND },
	63: { device: 0, generic: MAC_FLAG_FN },
};
const MAC_CAPS_LOCK_KEY_CODE = 57;

export function macKeyCodeToCode(keyCode: number): string {
	return MAC_KEY_CODES[keyCode] ?? "Unidentified";
}

function macFlagsToModifiers(flags: number): KeystrokeModifier[] {
	const modifiers: KeystrokeModifier[] = [];
	if (flags & MAC_FLAG_SHIFT) modifiers.push("shift");
	if (flags & MAC_FLAG_CONTROL) modifiers.push("ctrl");
	if (flags & MAC_FLAG_ALTERNATE) modifiers.push("alt");
	if (flags & MAC_FLAG_COMMAND) modifiers.push("meta");
	return modifiers;
}

function isMacModifierKeyDown(keyCode: number, flags: number) {
	const entry = MAC_MODIFIER_KEY_FLAGS[keyCode];
	if (!entry) {
		return false;
	}
	// Some virtual and remote keyboards only set the device-independent mask.
	if (entry.device !== 0 && (flags & MAC_DEVICE_MODIFIER_BITS) !== 0) {
		return (flags & entry.device) !== 0;
	}
	return (flags & entry.generic) !== 0;
}

/**
 * Parses a `KEY:<down|up|flags>:<virtual key code>:<CGEventFlags>` line from the native
 * macOS cursor monitor. Returns null for other lines. `flags` lines (modifier changes) become
 * a press or release of that modifier; Caps Lock reports a toggle, recorded as a press and
 * release. `KEY:reset` (secure input turned on) resets held keys and returns no transitions.
 */
export function parseMacKeyLine(line: string): KeyTransition[] | null {
	if (line === "KEY:reset") {
		resetHeldKeystrokes();
		return [];
	}

	const match = /^KEY:(down|up|flags):(\d+):(\d+)$/.exec(line);
	if (!match) {
		return null;
	}

	const keyCode = Number(match[2]);
	const flags = Number(match[3]);
	const code = macKeyCodeToCode(keyCode);
	const modifiers = macFlagsToModifiers(flags);
	const base = { code, modifiers, rawCode: keyCode };

	if (match[1] !== "flags") {
		return [{ ...base, type: match[1] as "down" | "up" }];
	}
	if (keyCode === MAC_CAPS_LOCK_KEY_CODE) {
		return [
			{ ...base, type: "down" },
			{ ...base, type: "up" },
		];
	}
	if (!MAC_MODIFIER_KEY_FLAGS[keyCode]) {
		return [];
	}
	return [{ ...base, type: isMacModifierKeyDown(keyCode, flags) ? "down" : "up" }];
}
