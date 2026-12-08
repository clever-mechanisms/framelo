import { describe, expect, it } from "vitest";
import {
	acceleratorKeyForCode,
	findGlobalHotkeyConflict,
	formatGlobalHotkey,
	type GlobalHotkey,
	hotkeyFromKeyboardEvent,
	resolveGlobalHotkeyDispatch,
	resolveRecorderHotkeyCommand,
	sanitizeGlobalHotkeys,
	toAccelerator,
	validateGlobalHotkey,
} from "./globalHotkeys";

const cmdShiftR: GlobalHotkey = { code: "KeyR", meta: true, shift: true };

describe("toAccelerator", () => {
	it("names ⌘ Command and ⌃ Control", () => {
		expect(toAccelerator(cmdShiftR)).toBe("Command+Shift+R");
		expect(toAccelerator({ code: "Digit2", ctrl: true, alt: true })).toBe("Control+Alt+2");
	});

	it("maps named and numpad keys and rejects keys it can't bind", () => {
		expect(acceleratorKeyForCode("ArrowLeft")).toBe("Left");
		expect(acceleratorKeyForCode("Numpad5")).toBe("num5");
		expect(acceleratorKeyForCode("F24")).toBe("F24");
		expect(acceleratorKeyForCode("F25")).toBeNull();
		expect(acceleratorKeyForCode("Escape")).toBeNull();
		expect(toAccelerator({ code: "IntlRo", ctrl: true, shift: true })).toBeNull();
	});
});

describe("validateGlobalHotkey", () => {
	it("accepts ⌘/⌃ with a second modifier", () => {
		expect(validateGlobalHotkey(cmdShiftR)).toBeNull();
		expect(validateGlobalHotkey({ code: "KeyR", ctrl: true, alt: true })).toBeNull();
	});

	it("refuses shortcuts that would replace typing or an app's ⌘+key command", () => {
		expect(validateGlobalHotkey({ code: "KeyC", meta: true })).toBe("needsModifier");
		expect(validateGlobalHotkey({ code: "KeyR", alt: true, shift: true })).toBe(
			"needsModifier",
		);
		expect(validateGlobalHotkey({ code: "KeyR" })).toBe("needsModifier");
	});

	it("allows bare F13-F24 but needs a modifier on F1-F12", () => {
		expect(validateGlobalHotkey({ code: "F13" })).toBeNull();
		expect(validateGlobalHotkey({ code: "F9" })).toBe("needsModifier");
		expect(validateGlobalHotkey({ code: "F9", shift: true })).toBeNull();
	});

	it("refuses system shortcuts", () => {
		expect(validateGlobalHotkey({ code: "Digit4", meta: true, shift: true })).toBe("reserved");
		expect(validateGlobalHotkey({ code: "KeyQ", meta: true, ctrl: true })).toBe("reserved");
		expect(validateGlobalHotkey({ code: "KeyS", meta: true, shift: true })).toBeNull();
	});
});

describe("sanitizeGlobalHotkeys", () => {
	it("keeps valid entries and drops unknown actions, invalid hotkeys and duplicates", () => {
		expect(
			sanitizeGlobalHotkeys({
				toggleRecording: { ...cmdShiftR, extra: 1 },
				togglePause: { code: "KeyP" },
				restartRecording: cmdShiftR,
				discardRecording: { code: "KeyD", meta: "yes", ctrl: true, alt: true },
				somethingElse: cmdShiftR,
			}),
		).toEqual({
			toggleRecording: cmdShiftR,
			discardRecording: { code: "KeyD", ctrl: true, alt: true },
		});
	});

	it("starts with nothing set for missing or malformed settings", () => {
		expect(sanitizeGlobalHotkeys(null)).toEqual({});
		expect(sanitizeGlobalHotkeys([cmdShiftR])).toEqual({});
		expect(sanitizeGlobalHotkeys("Command+Shift+R")).toEqual({});
	});
});

describe("findGlobalHotkeyConflict", () => {
	it("finds another action with the same keys", () => {
		const hotkeys = { toggleRecording: cmdShiftR };
		expect(findGlobalHotkeyConflict(hotkeys, "togglePause", { ...cmdShiftR })).toBe(
			"toggleRecording",
		);
		expect(findGlobalHotkeyConflict(hotkeys, "toggleRecording", cmdShiftR)).toBeNull();
		expect(
			findGlobalHotkeyConflict(hotkeys, "togglePause", { ...cmdShiftR, alt: true }),
		).toBeNull();
	});
});

describe("hotkeyFromKeyboardEvent", () => {
	const event = (code: string, mods: Partial<KeyboardEvent> = {}) => ({
		code,
		metaKey: false,
		ctrlKey: false,
		altKey: false,
		shiftKey: false,
		...mods,
	});

	it("waits while only modifiers are held", () => {
		expect(hotkeyFromKeyboardEvent(event("ShiftLeft", { shiftKey: true }))).toBeNull();
		expect(hotkeyFromKeyboardEvent(event("MetaRight", { metaKey: true }))).toBeNull();
	});

	it("records the physical key with its modifiers", () => {
		expect(hotkeyFromKeyboardEvent(event("KeyR", { metaKey: true, altKey: true }))).toEqual({
			code: "KeyR",
			meta: true,
			alt: true,
		});
	});
});

describe("formatGlobalHotkey", () => {
	it("uses Apple's modifier order", () => {
		expect(
			formatGlobalHotkey({ code: "KeyR", meta: true, ctrl: true, alt: true, shift: true }),
		).toBe("⌃⌥⇧⌘R");
		expect(formatGlobalHotkey({ code: "F5", ctrl: true })).toBe("⌃ F5");
		expect(formatGlobalHotkey(cmdShiftR)).toBe("⇧⌘R");
	});

	it("names special keys and accepts a translated Space", () => {
		expect(formatGlobalHotkey({ code: "Space", ctrl: true, alt: true }, "Leertaste")).toBe(
			"⌃⌥ Leertaste",
		);
		expect(formatGlobalHotkey({ code: "ArrowUp", ctrl: true, alt: true })).toBe("⌃⌥↑");
		expect(formatGlobalHotkey({ code: "Numpad1", ctrl: true, alt: true })).toBe("⌃⌥ Num 1");
	});
});

describe("resolveGlobalHotkeyDispatch", () => {
	const idle = { hudExists: true, hudVisible: true, recording: false };

	it("sends every action to the recorder bar while recording, even when it's hidden", () => {
		for (const action of [
			"toggleRecording",
			"togglePause",
			"restartRecording",
			"discardRecording",
		] as const) {
			expect(
				resolveGlobalHotkeyDispatch(action, {
					...idle,
					hudVisible: false,
					recording: true,
				}),
			).toBe("send");
		}
	});

	it("ignores pause, restart and discard when nothing is recording", () => {
		expect(resolveGlobalHotkeyDispatch("togglePause", idle)).toBe("ignore");
		expect(resolveGlobalHotkeyDispatch("restartRecording", idle)).toBe("ignore");
		expect(resolveGlobalHotkeyDispatch("discardRecording", { ...idle, hudExists: false })).toBe(
			"ignore",
		);
	});

	it("brings back a hidden recorder bar to start", () => {
		expect(resolveGlobalHotkeyDispatch("toggleRecording", idle)).toBe("send");
		expect(resolveGlobalHotkeyDispatch("toggleRecording", { ...idle, hudVisible: false })).toBe(
			"showAndSend",
		);
		expect(
			resolveGlobalHotkeyDispatch("toggleRecording", {
				...idle,
				hudExists: false,
				hudVisible: false,
			}),
		).toBe("show");
	});
});

describe("resolveRecorderHotkeyCommand", () => {
	const idle = {
		recording: false,
		paused: false,
		finalizing: false,
		starting: false,
		countdownActive: false,
		hasSelectedSource: true,
		sourceBusy: false,
	};
	const recording = { ...idle, recording: true };

	it("starts like the Record button, or opens the picker without a source", () => {
		expect(resolveRecorderHotkeyCommand("toggleRecording", idle)).toBe("start");
		expect(
			resolveRecorderHotkeyCommand("toggleRecording", { ...idle, hasSelectedSource: false }),
		).toBe("pickSource");
		expect(resolveRecorderHotkeyCommand("toggleRecording", { ...idle, sourceBusy: true })).toBe(
			null,
		);
		expect(resolveRecorderHotkeyCommand("togglePause", idle)).toBeNull();
	});

	it("runs the recording controls while recording", () => {
		expect(resolveRecorderHotkeyCommand("toggleRecording", recording)).toBe("stop");
		expect(resolveRecorderHotkeyCommand("togglePause", recording)).toBe("pause");
		expect(resolveRecorderHotkeyCommand("togglePause", { ...recording, paused: true })).toBe(
			"resume",
		);
		expect(resolveRecorderHotkeyCommand("restartRecording", recording)).toBe("restart");
		expect(resolveRecorderHotkeyCommand("discardRecording", recording)).toBe("discard");
	});

	it("does nothing while a recording starts, counts down or finalizes", () => {
		for (const busy of [{ starting: true }, { countdownActive: true }, { finalizing: true }]) {
			expect(
				resolveRecorderHotkeyCommand("toggleRecording", { ...idle, ...busy }),
			).toBeNull();
			expect(
				resolveRecorderHotkeyCommand("discardRecording", { ...recording, ...busy }),
			).toBeNull();
		}
	});
});
