import { describe, expect, it } from "vitest";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import type { ClipRegion } from "@/lib/scene/model/clips";
import {
	avoidCaptionBox,
	buildKeystrokeOverlayData,
	buildKeystrokeOverlaySegments,
	buildVisibleKeystrokeText,
	DEFAULT_KEYSTROKE_OVERLAY,
	findActiveKeystrokeSegment,
	isGlobalHotkeyPress,
	type KeystrokeOverlaySettings,
	keystrokeBounce,
	keystrokeFade,
	layoutKeystrokeOverlay,
	mapKeystrokesToTimeline,
	normalizeKeystrokeOverlaySettings,
	resolveKeystrokeOverlayFrame,
	wrapKeystrokeText,
} from "./keystrokeOverlay";
import type { KeystrokeEvent, KeystrokeGroup, KeystrokeModifier } from "./keystrokes";

function down(timeMs: number, code: string, key: string, modifiers: KeystrokeModifier[] = []) {
	return { timeMs, type: "down", code, key, modifiers } satisfies KeystrokeEvent;
}

function typed(text: string, startMs: number, gapMs = 100): KeystrokeEvent[] {
	return Array.from(text).map((char, index) =>
		down(startMs + index * gapMs, `Key${char.toUpperCase()}`, char),
	);
}

const enabled: KeystrokeOverlaySettings = { ...DEFAULT_KEYSTROKE_OVERLAY, enabled: true };
// 8 px per character keeps layout tests independent of fonts.
const measure = (text: string) => Array.from(text).length * 8;

function clip(id: string, startMs: number, endMs: number, sourceStartMs: number, speed = 1) {
	return { id, startMs, endMs, sourceStartMs, speed } as ClipRegion;
}

describe("keystroke overlay settings", () => {
	it("defaults to off with Cap's values", () => {
		expect(DEFAULT_KEYSTROKE_OVERLAY).toMatchObject({
			enabled: false,
			size: 50,
			backgroundColor: "#000000",
			backgroundOpacity: 95,
			position: "bottom-center",
			fontWeight: 400,
			fadeDurationMs: 150,
			lingerDurationMs: 800,
			groupingThresholdMs: 500,
		});
		expect(normalizeKeystrokeOverlaySettings(undefined)).toEqual(DEFAULT_KEYSTROKE_OVERLAY);
		expect(normalizeKeystrokeOverlaySettings([1, 2])).toEqual(DEFAULT_KEYSTROKE_OVERLAY);
	});

	it("keeps valid values, clamps ranges and drops invalid ones", () => {
		expect(
			normalizeKeystrokeOverlaySettings({
				enabled: true,
				size: 400,
				textColor: "#abc",
				backgroundColor: "red",
				backgroundOpacity: -5,
				position: "top-right",
				fontWeight: 600,
				fadeDurationMs: 9999,
				lingerDurationMs: Number.NaN,
				groupingThresholdMs: 10,
				uppercase: "yes",
				extra: 1,
			}),
		).toEqual({
			...DEFAULT_KEYSTROKE_OVERLAY,
			enabled: true,
			size: 100,
			textColor: "#AABBCC",
			backgroundOpacity: 0,
			position: "top-right",
			fadeDurationMs: 500,
			groupingThresholdMs: 50,
		});
	});

	it("loads projects saved before the overlay existed with it off", () => {
		const editor = normalizeProjectEditor({ wallpaper: "#123456" });
		expect(editor.keystrokeOverlay).toEqual(DEFAULT_KEYSTROKE_OVERLAY);
		expect(editor.keystrokeOverlay.enabled).toBe(false);
	});

	it("renders an old project with recorded keys exactly as before: no overlay data", () => {
		// A project saved before the overlay existed, with an edit and captions, next to a
		// recording that has keystrokes.
		const old = {
			wallpaper: "#123456",
			clipRegions: [
				{ id: "clip-1", startMs: 0, endMs: 2000, speed: 1 },
				{ id: "clip-2", startMs: 2000, endMs: 3000, sourceStartMs: 3000, speed: 2 },
			],
			autoCaptions: [{ id: "c1", startMs: 0, endMs: 2000, text: "hello" }],
		} as unknown as Parameters<typeof normalizeProjectEditor>[0];
		const editor = normalizeProjectEditor(old);
		expect(Object.hasOwn(old, "keystrokeOverlay")).toBe(false);
		expect(editor.keystrokeOverlay.enabled).toBe(false);
		// Null is what the preview, both exporters and the native skip check receive: nothing is
		// drawn and the native path stays eligible.
		expect(
			buildKeystrokeOverlayData([...typed("hello", 500), down(2600, "KeyK", "k", ["meta"])], {
				clips: editor.clipRegions,
				settings: editor.keystrokeOverlay,
			}),
		).toBeNull();
		// Saving and reloading keeps it off.
		const reloaded = normalizeProjectEditor(JSON.parse(JSON.stringify(editor)));
		expect(reloaded.keystrokeOverlay).toEqual(DEFAULT_KEYSTROKE_OVERLAY);
	});

	it("builds overlay data only when on and something shows", () => {
		const events = typed("hi", 500);
		expect(buildKeystrokeOverlayData(events, { clips: [], settings: enabled })).toMatchObject({
			settings: enabled,
			segments: [{ text: "hi" }],
		});
		expect(buildKeystrokeOverlayData([], { clips: [], settings: enabled })).toBeNull();
		// Every key is cut away by the edit.
		expect(
			buildKeystrokeOverlayData(events, {
				clips: [clip("a", 0, 400, 0)],
				settings: enabled,
			}),
		).toBeNull();
	});

	it("keeps the overlay settings of a saved project", () => {
		const saved = { ...enabled, position: "top-left" as const, size: 64 };
		expect(normalizeProjectEditor({ keystrokeOverlay: saved }).keystrokeOverlay).toEqual(saved);
	});
});

describe("mapKeystrokesToTimeline", () => {
	const events = [down(500, "KeyA", "a"), down(1500, "KeyB", "b"), down(2500, "KeyC", "c")];

	it("leaves times alone without clips", () => {
		expect(mapKeystrokesToTimeline(events, [])).toEqual(events);
	});

	it("drops keys in cut parts and shifts the rest", () => {
		// Source 1000-2000 is cut out: the second clip starts on the timeline at 1000.
		const clips = [clip("a", 0, 1000, 0), clip("b", 1000, 2000, 2000)];
		expect(mapKeystrokesToTimeline(events, clips).map((e) => [e.key, e.timeMs])).toEqual([
			["a", 500],
			["c", 1500],
		]);
	});

	it("follows a clip's speed", () => {
		const clips = [clip("fast", 0, 1500, 0, 2)];
		expect(mapKeystrokesToTimeline(events, clips).map((e) => [e.key, e.timeMs])).toEqual([
			["a", 250],
			["b", 750],
			["c", 1250],
		]);
	});

	it("shows a source range used twice twice, in timeline order", () => {
		const clips = [clip("second", 3000, 4000, 0), clip("first", 0, 1000, 0)];
		expect(mapKeystrokesToTimeline(events, clips).map((e) => e.timeMs)).toEqual([500, 3500]);
	});
});

describe("global hotkeys", () => {
	const stop = { code: "KeyR", meta: true, shift: true };

	it("matches the exact combination only", () => {
		expect(isGlobalHotkeyPress(down(0, "KeyR", "r", ["shift", "meta"]), [stop])).toBe(true);
		expect(isGlobalHotkeyPress(down(0, "KeyR", "r", ["meta"]), [stop])).toBe(false);
		expect(isGlobalHotkeyPress(down(0, "KeyR", "r", ["shift", "alt", "meta"]), [stop])).toBe(
			false,
		);
		expect(isGlobalHotkeyPress(down(0, "KeyT", "t", ["shift", "meta"]), [stop])).toBe(false);
		expect(
			isGlobalHotkeyPress({ ...down(0, "KeyR", "r", ["shift", "meta"]), type: "up" }, [stop]),
		).toBe(false);
	});

	it("never shows a registered hotkey", () => {
		const events = [
			down(100, "KeyK", "k", ["meta"]),
			down(2000, "KeyR", "r", ["shift", "meta"]),
		];
		const shown = buildKeystrokeOverlaySegments(events, {
			clips: [],
			settings: enabled,
			hotkeys: [stop],
		});
		expect(shown.map((segment) => segment.text)).toEqual(["⌘K"]);
		expect(
			buildKeystrokeOverlaySegments(events, { clips: [], settings: enabled }).map(
				(segment) => segment.text,
			),
		).toEqual(["⌘K", "⌘⇧R"]);
	});
});

describe("buildKeystrokeOverlaySegments", () => {
	it("is deterministic", () => {
		const events = [...typed("hello", 1000), down(1600, "Space", " "), ...typed("you", 1700)];
		const options = { clips: [clip("a", 0, 5000, 0)], settings: enabled };
		const first = buildKeystrokeOverlaySegments(events, options);
		expect(buildKeystrokeOverlaySegments(events, options)).toEqual(first);
		expect(first.map((segment) => segment.text)).toEqual(["hello", "you"]);
	});

	it("groups on the timeline, so linger is real time after a speed-up", () => {
		const events = typed("ab", 1000, 400);
		const [group] = buildKeystrokeOverlaySegments(events, {
			clips: [clip("fast", 0, 2500, 0, 2)],
			settings: enabled,
		});
		expect(group).toMatchObject({ startMs: 500, endMs: 700 + 800, text: "ab" });
		expect(group.keys).toEqual([
			{ code: "KeyA", offsetMs: 0 },
			{ code: "KeyB", offsetMs: 200 },
		]);
	});

	it("applies the grouping threshold, linger and filters", () => {
		const events = [...typed("ab", 0, 300), down(1000, "Enter", "Enter")];
		const groups = (settings: Partial<KeystrokeOverlaySettings>) =>
			buildKeystrokeOverlaySegments(events, {
				clips: [],
				settings: { ...enabled, ...settings },
			}).map((group) => [group.text, group.startMs, group.endMs]);
		expect(groups({})).toEqual([
			["ab", 0, 1100],
			["⏎", 1000, 1800],
		]);
		expect(groups({ groupingThresholdMs: 1000, lingerDurationMs: 100 })).toEqual([
			["ab⏎", 0, 1100],
		]);
		expect(groups({ groupingThresholdMs: 200 })).toEqual([
			["a", 0, 800],
			["b", 300, 1100],
			["⏎", 1000, 1800],
		]);
		expect(groups({ showSpecialKeys: false, groupingThresholdMs: 1000 })).toEqual([
			["ab", 0, 1100],
		]);
	});
});

describe("per-frame state", () => {
	const group = (text: string, startMs: number, endMs: number, gapMs = 100): KeystrokeGroup => ({
		text,
		startMs,
		endMs,
		keys: Array.from(text).map((_, index) => ({ code: "KeyA", offsetMs: index * gapMs })),
	});

	it("does not hide new typing behind the previous word's linger", () => {
		const segments = [group("previous", 7000, 7800), group("current", 7200, 8000)];
		expect(findActiveKeystrokeSegment(segments, 7500, 150)?.text).toBe("current");
		expect(findActiveKeystrokeSegment(segments, 8100, 150)?.text).toBe("current");
		expect(findActiveKeystrokeSegment(segments, 8150, 150)).toBeNull();
		expect(findActiveKeystrokeSegment(segments, 6999, 150)).toBeNull();
	});

	it("reveals typed keys as they were pressed", () => {
		const segment = group("hey", 1000, 2000);
		expect(buildVisibleKeystrokeText(segment, 1000)).toBe("h");
		expect(buildVisibleKeystrokeText(segment, 1099)).toBe("h");
		expect(buildVisibleKeystrokeText(segment, 1100)).toBe("he");
		expect(buildVisibleKeystrokeText(segment, 1250)).toBe("hey");
	});

	it("shows a shortcut whole", () => {
		const shortcut: KeystrokeGroup = {
			text: "⌘T",
			startMs: 1000,
			endMs: 1800,
			keys: [{ code: "KeyT", offsetMs: 0 }],
		};
		expect(buildVisibleKeystrokeText(shortcut, 1000)).toBe("⌘T");
		expect(buildVisibleKeystrokeText(shortcut, 999)).toBe("");
	});

	it("fades in, holds and fades out", () => {
		expect(keystrokeFade(1000, 1000, 2000, 150)).toBe(0);
		expect(keystrokeFade(1075, 1000, 2000, 150)).toBeCloseTo(0.5);
		expect(keystrokeFade(1500, 1000, 2000, 150)).toBe(1);
		expect(keystrokeFade(2075, 1000, 2000, 150)).toBeCloseTo(0.5);
		expect(keystrokeFade(2150, 1000, 2000, 150)).toBe(0);
		expect(keystrokeFade(1500, 1000, 2000, 0)).toBe(1);
		expect(keystrokeFade(2000, 1000, 2000, 0)).toBe(0);
	});

	it("bounces up into place and sinks before the end", () => {
		expect(keystrokeBounce(1000, 1000, 2000, 150)).toBe(-6);
		expect(keystrokeBounce(1075, 1000, 2000, 150)).toBeCloseTo(-1.5);
		expect(keystrokeBounce(1500, 1000, 2000, 150)).toBe(0);
		expect(keystrokeBounce(1925, 1000, 2000, 150)).toBeCloseTo(1.5);
		expect(keystrokeBounce(2000, 1000, 2000, 150)).toBe(6);
		expect(keystrokeBounce(1500, 1000, 2000, 0)).toBe(0);
	});

	it("resolves nothing when off and applies uppercase", () => {
		const data = { settings: enabled, segments: [group("hi", 0, 1000)] };
		expect(
			resolveKeystrokeOverlayFrame({ ...data, settings: DEFAULT_KEYSTROKE_OVERLAY }, 500),
		).toBe(null);
		expect(resolveKeystrokeOverlayFrame(data, 500)).toEqual({
			text: "hi",
			opacity: 1,
			bounce: 0,
		});
		expect(
			resolveKeystrokeOverlayFrame(
				{ ...data, settings: { ...enabled, uppercase: true } },
				500,
			)?.text,
		).toBe("HI");
		expect(resolveKeystrokeOverlayFrame(data, 5000)).toBeNull();
	});
});

describe("layout", () => {
	const frame = { text: "hello", opacity: 1, bounce: 0 };
	const layout = (settings: Partial<KeystrokeOverlaySettings>, extra = {}) =>
		layoutKeystrokeOverlay({
			settings: { ...enabled, ...settings },
			frame,
			frameWidth: 1920,
			frameHeight: 1080,
			measureText: measure,
			...extra,
		});

	it("sizes the box from the font like Cap", () => {
		const { box, fontSize, padding, radius } = layout({});
		expect(fontSize).toBe(50);
		expect(padding).toBeCloseTo(22.5);
		expect(radius).toBe(25);
		expect(box.width).toBeCloseTo(40 + 45);
		expect(box.height).toBeCloseTo(60 + 45);
		expect(box.x).toBeCloseTo((1920 - box.width) / 2);
		expect(box.y + box.height / 2).toBeCloseTo(1080 * 0.85);
	});

	it("scales with the frame height, so preview and export match", () => {
		const big = layout({});
		const small = layoutKeystrokeOverlay({
			settings: enabled,
			frame,
			frameWidth: 960,
			frameHeight: 540,
			measureText: (text) => measure(text) / 2,
		});
		expect(small.box.x * 2).toBeCloseTo(big.box.x);
		expect(small.box.y * 2).toBeCloseTo(big.box.y);
		expect(small.box.width * 2).toBeCloseTo(big.box.width);
	});

	it("places the box in each corner with a 5% margin", () => {
		expect(layout({ position: "top-left" }).box).toMatchObject({ x: 96 });
		const top = layout({ position: "top-left" }).box;
		expect(top.y + top.height / 2).toBeCloseTo(1080 * 0.08);
		const right = layout({ position: "bottom-right" }).box;
		expect(right.x + right.width).toBeCloseTo(1920 - 96);
	});

	it("moves the bounce in reference pixels", () => {
		const rest = layout({}).box.y;
		const bouncing = layoutKeystrokeOverlay({
			settings: enabled,
			frame: { ...frame, bounce: -6 },
			frameWidth: 1920,
			frameHeight: 1080,
			measureText: measure,
		}).box.y;
		expect(bouncing - rest).toBeCloseTo(-6);
	});

	it("wraps text wider than the frame", () => {
		const { lines, width } = wrapKeystrokeText("abcdefghij", 40, measure);
		expect(lines).toEqual(["abcde", "fghij"]);
		expect(width).toBe(40);
		expect(wrapKeystrokeText("", 40, measure).lines).toEqual([""]);
	});

	it("moves above the captions with Cap's gap", () => {
		const caption = { x: 100, y: 760, width: 400, height: 140 };
		const box = { x: 100, width: 300, height: 120 };
		expect(avoidCaptionBox(720, box, 1080, "bottom-center", caption)).toBe(625);
	});

	it("goes below the captions when there is no room above", () => {
		const caption = { x: 0, y: 50, width: 1920, height: 100 };
		const box = { x: 0, width: 300, height: 120 };
		expect(avoidCaptionBox(60, box, 1080, "bottom-center", caption)).toBe(165);
	});

	it("leaves the box alone when it is clear of the captions", () => {
		const caption = { x: 800, y: 900, width: 320, height: 100 };
		expect(
			avoidCaptionBox(
				720,
				{ x: 800, width: 300, height: 120 },
				1080,
				"bottom-center",
				caption,
			),
		).toBe(720);
		// Bottom left, beside a narrow caption.
		expect(
			avoidCaptionBox(860, { x: 96, width: 300, height: 120 }, 1080, "bottom-left", caption),
		).toBe(860);
		// Top positions never share the captions' lane.
		expect(
			avoidCaptionBox(880, { x: 800, width: 300, height: 120 }, 1080, "top-center", caption),
		).toBe(880);
	});

	it("keeps the default box clear of default captions", () => {
		const caption = { x: 760, y: 950, width: 400, height: 97 };
		const { box } = layout({}, { captionRect: caption });
		expect(box.y + box.height).toBeLessThanOrEqual(caption.y - 15);
	});
});
