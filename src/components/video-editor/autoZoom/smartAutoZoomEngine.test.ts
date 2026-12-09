import { describe, expect, it, vi } from "vitest";
import type { KeystrokeEvent } from "@/lib/keystrokes";
import type { ExtendedCursorTelemetryPoint as Sample } from "@/lib/scene/camera/smartZoomTypes";
import {
	buildInteractionZoomSuggestions,
	buildSmartAutoZoomSuggestions,
	type SmartAutoZoomOptions,
} from "./smartAutoZoomEngine";

const click = (timeMs: number, cx = 0.1, cy = 0.4, extra: Partial<Sample> = {}): Sample => ({
	timeMs,
	cx,
	cy,
	interactionType: "click",
	...extra,
});
const key = (
	timeMs: number,
	code = "KeyA",
	modifiers: KeystrokeEvent["modifiers"] = [],
	type: KeystrokeEvent["type"] = "down",
): KeystrokeEvent => ({
	timeMs,
	code,
	key: code === "Space" ? " " : code.slice(-1),
	modifiers,
	type,
});
const generate = (cursorTelemetry: Sample[], options: Partial<SmartAutoZoomOptions> = {}) =>
	buildInteractionZoomSuggestions({ cursorTelemetry, totalMs: 10000, ...options }).suggestions;
const rect = { x: 0.6, y: 0.5, width: 0.3, height: 0.3 };
const dirty = { timeMs: 1200, rects: [rect], totalCoverage: 0.09 };
describe("smart interactions", () => {
	it.each([
		{ inBounds: false },
		{ semanticTarget: { role: "AXButton", isNoise: true } },
		...["AXScrollBar", "AXGrowArea", "AXSplitter", "AXRuler"].map((role) => ({
			semanticTarget: { role },
		})),
	])("suppresses invalid clicks %j", (props) => {
		expect(generate([click(1000, 0.2, 0.3, props)])).toEqual([]);
	});
	it("drops stop clicks, significant scroll wheel events and stray focus clicks", () => {
		expect(generate([click(9400)])).toEqual([]);
		for (const [deltaY, velocity] of [
			[4, 0],
			[0, 20],
		]) {
			expect(
				generate([click(1000)], {
					telemetryExtras: {
						scrollEvents: [{ timeMs: 1250, deltaX: 0, deltaY, velocity }],
					},
				}),
			).toEqual([]);
		}
		const leave = click(1220, 0.9, 0.9, { interactionType: "move" });
		expect(generate([click(1000), leave])).toEqual([]);
		expect(
			generate([click(1000), leave], { telemetryExtras: { dirtyRects: [dirty] } }),
		).toHaveLength(1);
	});
	it("anticipates a fast approach and holds meaningful targets longer", () => {
		const trajectory = [
			click(550, 0.6, 0.8, { interactionType: "move" }),
			click(1000, 0.1, 0.4, {
				semanticTarget: { role: "AXMenuButton", containerBounds: rect },
			}),
		];
		const [r] = generate(trajectory);
		expect(r).toMatchObject({ start: 550, end: 2800, targetRect: rect, visualOutcome: "none" });
		expect(r.scale).toBeCloseTo(0.68 / 0.3);
		expect(r.focus.cx).toBeCloseTo(0.75 * 0.86 + 0.07);
		expect(generate(trajectory, { preset: "dynamic" })[0].start).toBe(580);
	});
	it("adjusts depth and density to the preset and zero-change evidence", () => {
		const plain = click(1000);
		expect(generate([plain], { preset: "subtle" })).toEqual([]);
		expect(generate([plain], { preset: "balanced" })[0].scale).toBe(1.8);
		expect(
			generate([plain], {
				preset: "dynamic",
				telemetryExtras: { dirtyRects: [{ ...dirty, rects: [], totalCoverage: 0 }] },
			})[0].scale,
		).toBe(2.1);
		expect(
			generate([plain], {
				telemetryExtras: { dirtyRects: [{ ...dirty, rects: [], totalCoverage: 0 }] },
			}),
		).toEqual([]);
	});
	it("locks a small drag to its midpoint and fits a large drag's complete path", () => {
		const [small] = generate([
			click(1000),
			click(1600, 0.22, 0.4, { interactionType: "mouseup" }),
		]);
		expect(small).toMatchObject({
			start: 650,
			end: 2300,
			mode: "manual",
			focus: { cx: 0.16, cy: 0.4 },
		});
		expect(small.waypoints).toBeUndefined();
		const path = [
			click(1000),
			...[0.3, 0.5, 0.8, 0.6].map((cx, i) =>
				click(1100 + i * 100, cx, 0.5, { interactionType: "move" }),
			),
			click(1700, 0.4, 0.4, { interactionType: "mouseup" }),
		];
		const [large] = generate(path);
		expect(large.waypoints).toHaveLength(4);
		expect(large).toMatchObject({
			end: 2400,
			scale: 1.3,
			mode: "auto",
			targetRect: { x: 0.1, y: 0.4 },
		});
		expect(large.targetRect?.width).toBeCloseTo(0.7);
	});
	it("extends a click through a typing burst and frames its caret", () => {
		const samples = [
			click(1000, 0.1, 0.1, { semanticTarget: { role: "AXTextField", caretBounds: rect } }),
		];
		const [r] = generate(samples, {
			keystrokeEvents: [2100, 2300, 2800, 4120].map((t) => key(t)),
		});
		expect(r).toMatchObject({ end: 5020, targetRect: rect });
	});
	it("requires three printable keydowns in the initial window, and extends across slower keys", () => {
		expect(
			generate([], {
				keystrokeEvents: [key(1000), key(1900), key(2800), key(2900, "KeyA", [], "up")],
			}),
		).toEqual([]);
		const keys = [1000, 2100, 2600, 2800, 4100].map((t) => key(t));
		expect(generate([], { keystrokeEvents: keys })).toMatchObject([
			{ start: 1800, end: 5000, focus: { cx: 0.5, cy: 0.5 } },
		]);
		expect(
			generate([click(800, 0.4, 0.8, { interactionType: "move" })], {
				keystrokeEvents: keys,
			})[0].focus,
		).toEqual({ cx: 0.4, cy: 0.8 });
	});
	it.each([
		["KeyK", ["meta"]],
		["KeyP", ["ctrl"]],
		["KeyP", ["meta", "shift"]],
		["Space", ["meta"]],
	] as const)("frames shortcut %s %s and holds through follow-up typing", (code, mods) => {
		const keys = [key(1000, code, [...mods]), key(1800), key(1900), key(2400)];
		expect(generate([], { keystrokeEvents: keys })[0]).toMatchObject({
			focus: { cx: 0.5, cy: 0.36 },
			end: 3300,
		});
		expect(
			generate([], { keystrokeEvents: keys, telemetryExtras: { dirtyRects: [dirty] } })[0]
				.targetRect,
		).toEqual(rect);
	});
	it("holds on the cause then frames the remote effect, even when the effect click is quiet", () => {
		const [cause, effect] = generate([click(1000), click(2200, 0.75, 0.65)], {
			telemetryExtras: { dirtyRects: [dirty] },
		});
		expect(cause).toMatchObject({
			end: 1240,
			focus: { cx: 0.1, cy: 0.4 },
			visualOutcome: "localRemoteResult",
		});
		expect(effect).toMatchObject({ targetRect: rect, start: 1850 });
		expect(effect.focus.cx).toBeCloseTo(0.715);
		const [remote] = generate([click(1000)], { telemetryExtras: { dirtyRects: [dirty] } });
		expect(remote.focus).toEqual(effect.focus);
	});
	it("cuts a zoom before fullscreen/app transitions and never clusters across them", () => {
		const samples = [
			click(900, 0.1, 0.4, { cursorType: "pointer" }),
			click(2000),
			click(3500, 0.1, 0.4, { cursorType: "pointer" }),
		];
		for (const telemetryExtras of [
			{ appSwitches: [{ timeMs: 2150, appName: "Editor" }] },
			{ dirtyRects: [{ ...dirty, timeMs: 2150, totalCoverage: 0.5 }] },
		]) {
			const windows = generate(samples, { telemetryExtras });
			expect(windows).toHaveLength(2);
			expect(windows[0].end).toBeLessThan(2000);
			expect(windows[1].start).toBeGreaterThan(2150);
		}
	});
	it("separates distant actions, caps clusters and leaves room for a camera pull-back", () => {
		expect(generate([click(1000), click(1700, 0.7, 0.7)])).toHaveLength(2);
		for (const [preset, limit] of [
			["subtle", 12000],
			["balanced", 13500],
			["dynamic", 15000],
		] as const) {
			const clicks = Array.from({ length: 28 }, (_, i) =>
				click(1000 + i * 1000, 0.5, 0.4, { cursorType: "pointer" }),
			);
			const windows = generate(clicks, { totalMs: 35000, preset });
			expect(windows.length).toBeGreaterThan(1);
			for (let i = 0; i < windows.length; i++) {
				expect(windows[i].end - windows[i].start).toBeLessThanOrEqual(limit);
				if (i) expect(windows[i].start - windows[i - 1].end).toBeGreaterThanOrEqual(700);
			}
		}
	});
	it("keeps all evidence and windows inside the originating clip, even on adjacent timeline clips", () => {
		const clips = [
			{ startMs: 0, endMs: 1500, sourceStartMs: 3000, speed: 2 },
			{ startMs: 1500, endMs: 5000, sourceStartMs: 9000 },
		];
		const regions = generate([click(5800), click(8000), click(9100)], { clipRegions: clips });
		expect(regions).toHaveLength(2);
		expect(regions[0].end).toBe(1500);
		expect(regions[1].start).toBe(1500);
	});
	it("prefers native dirty rects and translates fallback seeks back to source time", async () => {
		const sampleFrame = vi.fn(async () => null);
		const input = {
			totalMs: 2000,
			clipRegions: [{ startMs: 0, endMs: 2000, speed: 2, sourceStartMs: 5000 }],
			cursorTelemetry: [click(7000)],
			frameSampler: { sampleFrame },
		};
		await buildSmartAutoZoomSuggestions({
			...input,
			telemetryExtras: { dirtyRects: [{ ...dirty, timeMs: 7200 }] },
		});
		expect(sampleFrame).not.toHaveBeenCalled();
		const result = await buildSmartAutoZoomSuggestions(input);
		expect(result.status).toBe("ok");
		expect(sampleFrame.mock.calls.flat()).toEqual([6760]);
	});
	it("adds an autonomous popup during a recording without telemetry", async () => {
		const sampleFrame = vi.fn(async (t: number) => {
			const data = new Uint8ClampedArray(32 * 18 * 4);
			if (t >= 1000) data.fill(255, 32 * 6 * 4, 32 * 8 * 4);
			return { width: 32, height: 18, data };
		});
		const result = await buildSmartAutoZoomSuggestions({
			cursorTelemetry: [],
			totalMs: 5000,
			frameSampler: { sampleFrame },
		});
		expect(result.suggestions).toMatchObject([
			{
				start: 900,
				source: "auto",
				visualOutcome: "localRemoteResult",
				targetRect: { y: 6 / 18, height: 2 / 18 },
			},
		]);
	});
	it("captures fast <100ms post-click dirty rects stored in the floored 100ms bucket", () => {
		const regions = generate([click(1040, 0.2, 0.5)], {
			telemetryExtras: { dirtyRects: [{ ...dirty, timeMs: 1000 }] },
		});
		expect(regions).toHaveLength(1);
		expect(regions[0].visualOutcome).toBe("localRemoteResult");
	});
});
it("keeps a rounded last source frame with its own clip", () => {
	const regions = generate([click(2199)], {
		clipRegions: [
			{ startMs: 0, endMs: 1000, sourceStartMs: 200, speed: 2 },
			{ startMs: 1000, endMs: 4000, sourceStartMs: 8000 },
		],
	});
	expect(regions).toMatchObject([{ start: 650, end: 1000 }]);
});
