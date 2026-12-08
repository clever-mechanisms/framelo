import { describe, expect, it } from "vitest";
import {
	getKeystrokesPathForVideo,
	groupKeystrokes,
	type KeystrokeEvent,
	type KeystrokeModifier,
	keyLabelForCode,
	modifierForCode,
	normalizeKeystrokeEvents,
} from "./keystrokes";

function press(
	timeMs: number,
	code: string,
	modifiers: KeystrokeModifier[] = [],
): KeystrokeEvent[] {
	const key = keyLabelForCode(code);
	return [
		{ timeMs, type: "down", code, key, modifiers },
		{ timeMs: timeMs + 40, type: "up", code, key, modifiers },
	];
}

function typed(startMs: number, text: string, stepMs = 100): KeystrokeEvent[] {
	return Array.from(text).flatMap((char, index) =>
		press(startMs + index * stepMs, char === " " ? "Space" : `Key${char.toUpperCase()}`),
	);
}

describe("keyLabelForCode", () => {
	it("labels keys like an unshifted US layout", () => {
		expect(keyLabelForCode("KeyA")).toBe("a");
		expect(keyLabelForCode("Digit7")).toBe("7");
		expect(keyLabelForCode("Numpad3")).toBe("3");
		expect(keyLabelForCode("Space")).toBe(" ");
		expect(keyLabelForCode("Slash")).toBe("/");
		expect(keyLabelForCode("ShiftRight")).toBe("Shift");
		expect(keyLabelForCode("MetaLeft")).toBe("Meta");
		expect(keyLabelForCode("NumpadEnter")).toBe("Enter");
		expect(keyLabelForCode("ArrowUp")).toBe("ArrowUp");
		expect(keyLabelForCode("F5")).toBe("F5");
	});

	it("knows which codes are modifiers", () => {
		expect(modifierForCode("ControlRight")).toBe("ctrl");
		expect(modifierForCode("AltLeft")).toBe("alt");
		expect(modifierForCode("KeyA")).toBeNull();
	});
});

describe("getKeystrokesPathForVideo", () => {
	it("puts the keystrokes next to the cursor telemetry", () => {
		expect(getKeystrokesPathForVideo("/rec/recording-1.mp4")).toBe(
			"/rec/recording-1.mp4.keystrokes.json",
		);
	});
});

describe("normalizeKeystrokeEvents", () => {
	it("reads the versioned file and keeps valid events in time order", () => {
		const events = normalizeKeystrokeEvents({
			version: 1,
			platform: "darwin",
			events: [
				{ timeMs: 50, type: "up", code: "KeyB", key: "b", modifiers: ["meta", "shift"] },
				{ timeMs: 10, type: "down", code: "KeyB", modifiers: ["bogus", "shift"] },
				{ timeMs: 50, type: "down", code: "KeyC", key: "c", modifiers: [], rawCode: 8 },
				{ timeMs: -5, type: "down", code: "KeyD", key: "d", modifiers: [] },
				{ timeMs: 20, type: "press", code: "KeyE" },
				{ timeMs: Number.NaN, type: "down", code: "KeyF" },
				{ timeMs: 30, type: "down", code: "" },
				null,
				"KeyG",
			],
		});

		expect(events).toEqual([
			{ timeMs: 0, type: "down", code: "KeyD", key: "d", modifiers: [] },
			{ timeMs: 10, type: "down", code: "KeyB", key: "b", modifiers: ["shift"] },
			{ timeMs: 50, type: "up", code: "KeyB", key: "b", modifiers: ["shift", "meta"] },
			{ timeMs: 50, type: "down", code: "KeyC", key: "c", modifiers: [], rawCode: 8 },
		]);
	});

	it("accepts a bare event array and ignores anything else", () => {
		expect(normalizeKeystrokeEvents([{ timeMs: 1, type: "down", code: "KeyA" }])).toHaveLength(
			1,
		);
		expect(normalizeKeystrokeEvents(null)).toEqual([]);
		expect(normalizeKeystrokeEvents({ events: "nope" })).toEqual([]);
	});
});

describe("groupKeystrokes", () => {
	it("groups typed words and ends a word on Space", () => {
		const groups = groupKeystrokes(typed(1000, "hi there"));

		expect(groups.map((group) => group.text)).toEqual(["hi", "there"]);
		expect(groups[0]).toMatchObject({ startMs: 1000, endMs: 1200 + 800 });
		expect(groups[0].keys).toEqual([
			{ code: "KeyH", offsetMs: 0 },
			{ code: "KeyI", offsetMs: 100 },
		]);
		expect(groups[1]).toMatchObject({ startMs: 1300, endMs: 1700 + 800 });
	});

	it("starts a new group after a pause longer than the threshold", () => {
		const groups = groupKeystrokes([...typed(0, "ab"), ...typed(2000, "cd")], {
			groupingThresholdMs: 500,
			lingerMs: 300,
		});

		expect(groups.map((group) => [group.text, group.startMs, group.endMs])).toEqual([
			["ab", 0, 400],
			["cd", 2000, 2400],
		]);
	});

	it("shows a lone Space and removes characters on Backspace", () => {
		const groups = groupKeystrokes([
			...press(0, "Space"),
			...typed(2000, "cat"),
			...press(2300, "Backspace"),
			...press(2400, "KeyR"),
		]);

		expect(groups.map((group) => group.text)).toEqual(["␣", "car"]);
	});

	it("applies Shift to the typed character", () => {
		const groups = groupKeystrokes([
			...press(0, "ShiftLeft", ["shift"]),
			...press(20, "KeyH", ["shift"]),
			...press(120, "KeyI"),
			...press(220, "Digit1", ["shift"]),
		]);

		expect(groups.map((group) => group.text)).toEqual(["Hi!"]);
	});

	it("shows shortcuts on their own and hides bare modifier presses", () => {
		const groups = groupKeystrokes([
			...typed(0, "ab"),
			...press(150, "MetaLeft", ["meta"]),
			...press(200, "KeyK", ["shift", "meta"]),
			...press(300, "Enter", ["ctrl"]),
		]);

		expect(groups.map((group) => group.text)).toEqual(["ab", "⌘⇧K", "⌃⏎"]);
		expect(groups[0].endMs).toBe(100 + 800);
	});

	it("shows special keys as symbols in the typing group unless turned off", () => {
		const events = [...press(0, "ArrowLeft"), ...press(100, "Tab")];

		expect(groupKeystrokes(events).map((group) => group.text)).toEqual(["←⇥"]);
		expect(
			groupKeystrokes([
				...typed(0, "ok"),
				...press(200, "Enter"),
				...press(2000, "ArrowDown"),
			]).map((group) => [group.text, group.startMs, group.endMs]),
		).toEqual([
			["ok⏎", 0, 200 + 800],
			["↓", 2000, 2000 + 800],
		]);
		expect(groupKeystrokes(events, { showSpecialKeys: false })).toEqual([]);
		expect(groupKeystrokes(press(0, "KeyC", ["meta"]), { showShortcuts: false })).toEqual([]);
	});
});
