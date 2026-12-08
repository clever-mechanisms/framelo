import { describe, expect, it } from "vitest";
import {
	DEFAULT_SHORTCUTS,
	FIXED_SHORTCUTS,
	findConflict,
	formatBinding,
	formatFixedShortcut,
	getDefaultKeyName,
	SCROLL_KEY,
	WORD_KEYS,
} from "./shortcuts";

const fixed = (id: string) => {
	const shortcut = FIXED_SHORTCUTS.find((entry) => entry.id === id);
	if (!shortcut) throw new Error(`missing fixed shortcut ${id}`);
	return shortcut;
};

describe("formatFixedShortcut", () => {
	it("names modifiers with the system's symbols", () => {
		expect(formatFixedShortcut(fixed("zoomTimeline"))).toBe("⌘ Scroll");
		expect(formatFixedShortcut(fixed("panTimeline"))).toBe("⇧ Scroll");
		expect(formatFixedShortcut(fixed("cycleBackward"))).toBe("⇧ Tab");
		expect(formatFixedShortcut(fixed("openPreferences"))).toBe("⌘,");
		expect(formatFixedShortcut(fixed("dragWithoutSnapping"))).toBe("⌘ Drag");
	});

	it("orders modifiers like the system and the global hotkeys", () => {
		expect(formatBinding({ key: "z", ctrl: true, shift: true })).toBe("⇧⌘Z");
		expect(formatBinding({ key: "k", ctrl: true, shift: true, alt: true })).toBe("⌥⇧⌘K");
	});

	it("joins alternative keys and accepts translated key names", () => {
		expect(formatFixedShortcut(fixed("deleteSelected"))).toBe("Del / ⌫");
		expect(formatFixedShortcut(fixed("panTimeline"), { [SCROLL_KEY]: "Scrollen" })).toBe(
			"⇧ Scrollen",
		);
	});

	it("names word keys in English unless a translation is passed", () => {
		const german = { [WORD_KEYS.space]: "Leertaste", [WORD_KEYS.delete]: "Entf" };
		expect(formatBinding(DEFAULT_SHORTCUTS.playPause)).toBe("Space");
		expect(formatBinding(DEFAULT_SHORTCUTS.playPause, german)).toBe("Leertaste");
		expect(formatFixedShortcut(fixed("deleteSelected"), german)).toBe("Entf / ⌫");
		for (const key of Object.values(WORD_KEYS)) {
			expect(getDefaultKeyName(key)).not.toBe(key.toUpperCase());
		}
	});
});

describe("findConflict", () => {
	it("reports the fixed shortcut a binding would shadow", () => {
		const conflict = findConflict({ key: ",", ctrl: true }, "addZoom", DEFAULT_SHORTCUTS);
		expect(conflict).toEqual({ type: "fixed", shortcut: fixed("openPreferences") });
		expect(findConflict({ key: "backspace" }, "addZoom", DEFAULT_SHORTCUTS)).toEqual({
			type: "fixed",
			shortcut: fixed("deleteSelected"),
		});
	});

	it("reports another configurable action using the binding", () => {
		expect(findConflict({ key: "c" }, "addZoom", DEFAULT_SHORTCUTS)).toEqual({
			type: "configurable",
			action: "splitClip",
		});
		expect(findConflict({ key: "j" }, "addZoom", DEFAULT_SHORTCUTS)).toBeNull();
	});
});
