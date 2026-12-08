import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	getActiveKeystrokes,
	type KeyTransition,
	macKeyCodeToCode,
	parseMacKeyLine,
	persistPendingKeystrokes,
	readKeystrokeTelemetry,
	recordKeystroke,
	snapshotKeystrokesForPersistence,
	startKeystrokeCapture,
	stopKeystrokeCapture,
	trimKeystrokesAfter,
	writeKeystrokeTelemetry,
} from "./keystrokes";

const key = (type: "down" | "up", code: string): KeyTransition => ({
	type,
	code,
	modifiers: [],
});

const recorded = () => getActiveKeystrokes().map((event) => [event.timeMs, event.type, event.code]);

beforeEach(() => {
	startKeystrokeCapture(true);
});

afterEach(() => {
	stopKeystrokeCapture();
});

describe("recordKeystroke", () => {
	it("records nothing unless keystroke recording is on", () => {
		startKeystrokeCapture(false);

		expect(recordKeystroke(key("down", "KeyA"), 10)).toBe(false);
		expect(getActiveKeystrokes()).toEqual([]);
	});

	it("records presses and releases with a US label and sorted modifiers", () => {
		recordKeystroke(
			{ type: "down", code: "KeyK", modifiers: ["meta", "shift"], rawCode: 40 },
			5,
		);

		expect(getActiveKeystrokes()).toEqual([
			{
				timeMs: 5,
				type: "down",
				code: "KeyK",
				key: "k",
				modifiers: ["shift", "meta"],
				rawCode: 40,
			},
		]);
	});

	it("drops auto-repeat presses and releases without a recorded press", () => {
		recordKeystroke(key("up", "KeyQ"), 1);
		recordKeystroke(key("down", "KeyA"), 10);
		recordKeystroke(key("down", "KeyA"), 40);
		recordKeystroke(key("down", "KeyA"), 70);
		recordKeystroke(key("up", "KeyA"), 90);
		recordKeystroke(key("up", "KeyA"), 95);
		recordKeystroke(key("down", "KeyA"), 120);

		expect(recorded()).toEqual([
			[10, "down", "KeyA"],
			[90, "up", "KeyA"],
			[120, "down", "KeyA"],
		]);
	});

	it("skips keys pressed while paused but still tracks what is held", () => {
		recordKeystroke(key("down", "KeyA"), 10);
		recordKeystroke(key("up", "KeyA"), null);
		recordKeystroke(key("down", "KeyB"), null);
		recordKeystroke(key("up", "KeyB"), 200);
		recordKeystroke(key("down", "KeyA"), 210);

		expect(recorded()).toEqual([
			[10, "down", "KeyA"],
			[210, "down", "KeyA"],
		]);
	});

	it("tells unidentified keys apart by their raw code", () => {
		recordKeystroke({ type: "down", code: "Unidentified", modifiers: [], rawCode: 1 }, 1);
		recordKeystroke({ type: "down", code: "Unidentified", modifiers: [], rawCode: 2 }, 2);

		expect(getActiveKeystrokes()).toHaveLength(2);
	});

	it("drops events after a pause boundary", () => {
		recordKeystroke(key("down", "KeyA"), 10);
		recordKeystroke(key("down", "KeyB"), 500);

		trimKeystrokesAfter(100);
		recordKeystroke(key("up", "KeyB"), 600);
		recordKeystroke(key("up", "KeyA"), 610);

		expect(recorded()).toEqual([
			[10, "down", "KeyA"],
			[610, "up", "KeyA"],
		]);
	});
});

describe("macOS key lines", () => {
	it("maps virtual key codes to KeyboardEvent codes", () => {
		expect(macKeyCodeToCode(0)).toBe("KeyA");
		expect(macKeyCodeToCode(36)).toBe("Enter");
		expect(macKeyCodeToCode(126)).toBe("ArrowUp");
		expect(macKeyCodeToCode(999)).toBe("Unidentified");
	});

	it("parses presses and releases with their modifiers", () => {
		expect(parseMacKeyLine(`KEY:down:40:${0x100000 | 0x20000}`)).toEqual([
			{ type: "down", code: "KeyK", modifiers: ["shift", "meta"], rawCode: 40 },
		]);
		expect(parseMacKeyLine("KEY:up:0:256")).toEqual([
			{ type: "up", code: "KeyA", modifiers: [], rawCode: 0 },
		]);
	});

	it("turns modifier changes into presses and releases of that key", () => {
		const leftShift = 0x20000 | 0x2;
		const bothShifts = 0x20000 | 0x2 | 0x4;
		expect(parseMacKeyLine(`KEY:flags:56:${leftShift}`)?.[0]).toMatchObject({
			type: "down",
			code: "ShiftLeft",
		});
		expect(parseMacKeyLine(`KEY:flags:60:${bothShifts}`)?.[0]).toMatchObject({
			type: "down",
			code: "ShiftRight",
		});
		// Releasing the right Shift while the left one is still held.
		expect(parseMacKeyLine(`KEY:flags:60:${leftShift}`)?.[0]).toMatchObject({
			type: "up",
			code: "ShiftRight",
			modifiers: ["shift"],
		});
		expect(parseMacKeyLine("KEY:flags:55:256")?.[0]).toMatchObject({
			type: "up",
			code: "MetaLeft",
		});
	});

	it("parses lines captured from the helper (posted Shift and F19 presses)", () => {
		const lines = [
			"KEY:flags:56:537001984",
			"KEY:flags:56:536870912",
			"KEY:down:80:545259520",
			"KEY:up:80:545259520",
		];

		for (const transition of lines.flatMap((line) => parseMacKeyLine(line) ?? [])) {
			recordKeystroke(transition, 0);
		}

		expect(
			getActiveKeystrokes().map((event) => [event.type, event.code, event.modifiers]),
		).toEqual([
			["down", "ShiftLeft", ["shift"]],
			["up", "ShiftLeft", []],
			["down", "F19", []],
			["up", "F19", []],
		]);
	});

	it("falls back to the generic modifier mask without left/right bits", () => {
		expect(parseMacKeyLine(`KEY:flags:59:${0x40000}`)?.[0]).toMatchObject({
			type: "down",
			code: "ControlLeft",
		});
	});

	it("records a Caps Lock toggle as a press and release", () => {
		expect(parseMacKeyLine(`KEY:flags:57:${0x10000}`)?.map((t) => t.type)).toEqual([
			"down",
			"up",
		]);
	});

	it("resets held keys when secure input starts and ignores other lines", () => {
		recordKeystroke(key("down", "KeyA"), 10);
		expect(parseMacKeyLine("KEY:reset")).toEqual([]);
		recordKeystroke(key("down", "KeyA"), 20);

		expect(recorded()).toEqual([
			[10, "down", "KeyA"],
			[20, "down", "KeyA"],
		]);
		expect(parseMacKeyLine("STATE:arrow")).toBeNull();
		expect(parseMacKeyLine("KEY:down:abc:0")).toBeNull();
	});
});

describe("keystroke persistence", () => {
	let dir: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-keystrokes-"));
	});

	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("saves a recording's keystrokes next to the video and reads them back", async () => {
		const video = path.join(dir, "recording-1.mp4");
		recordKeystroke(key("down", "KeyA"), 10);
		recordKeystroke(key("up", "KeyA"), 60);
		snapshotKeystrokesForPersistence();
		snapshotKeystrokesForPersistence();
		await persistPendingKeystrokes(video);

		const file = JSON.parse(await fs.readFile(`${video}.keystrokes.json`, "utf8"));
		expect(file).toMatchObject({ version: 1, platform: process.platform });
		expect(file.events).toHaveLength(2);
		expect((await readKeystrokeTelemetry(video)).map((event) => event.type)).toEqual([
			"down",
			"up",
		]);
		expect(getActiveKeystrokes()).toEqual([]);
	});

	it("writes no file for a recording without keystrokes", async () => {
		const video = path.join(dir, "recording-2.mp4");
		snapshotKeystrokesForPersistence();
		await persistPendingKeystrokes(video);

		await expect(fs.access(`${video}.keystrokes.json`)).rejects.toThrow();
		expect(await readKeystrokeTelemetry(video)).toEqual([]);
	});

	it("starts each recording with an empty log", async () => {
		const video = path.join(dir, "recording-3.mp4");
		recordKeystroke(key("down", "KeyA"), 10);
		snapshotKeystrokesForPersistence();
		startKeystrokeCapture(true);
		await persistPendingKeystrokes(video);

		await expect(fs.access(`${video}.keystrokes.json`)).rejects.toThrow();
	});

	it("removes the file when rewritten without events and reads a byte order mark", async () => {
		const video = path.join(dir, "recording-4.mp4");
		await fs.writeFile(
			`${video}.keystrokes.json`,
			`﻿${JSON.stringify({ version: 1, events: [{ timeMs: 1, type: "down", code: "KeyZ" }] })}`,
		);
		expect((await readKeystrokeTelemetry(video))[0]).toMatchObject({ code: "KeyZ", key: "z" });

		await writeKeystrokeTelemetry(video, []);
		await expect(fs.access(`${video}.keystrokes.json`)).rejects.toThrow();
	});

	it("reads nothing from a newer, incompatible format version", async () => {
		const video = path.join(dir, "recording-5.mp4");
		await fs.writeFile(
			`${video}.keystrokes.json`,
			JSON.stringify({ version: 2, events: [{ timeMs: 1, type: "down", code: "KeyZ" }] }),
		);

		expect(await readKeystrokeTelemetry(video)).toEqual([]);
	});
});
