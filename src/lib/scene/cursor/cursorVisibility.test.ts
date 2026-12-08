import { describe, expect, it } from "vitest";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import {
	CURSOR_IDLE_FADE_OUT_MS,
	CURSOR_PRESS_DURATION_MS,
	CURSOR_PRESS_SCALE,
	freezeCursorTelemetryInRanges,
	getCursorFreezeSourceRanges,
	getCursorFreezeStartMs,
	getCursorIdleOpacity,
	getCursorPressProgress,
	getCursorPressScale,
	normalizeCursorFreezeAtEndSeconds,
	normalizeCursorHideWhenIdleDelayMs,
} from "./cursorVisibility";

function sample(
	timeMs: number,
	cx: number,
	cy: number,
	interactionType?: CursorTelemetryPoint["interactionType"],
): CursorTelemetryPoint {
	return { timeMs, cx, cy, interactionType };
}

describe("getCursorPressProgress", () => {
	const pressAndRelease = [
		sample(0, 0.5, 0.5),
		sample(1000, 0.5, 0.5, "click"),
		sample(1300, 0.5, 0.5, "mouseup"),
		sample(3000, 0.5, 0.5),
	];

	it("stays at rest away from clicks", () => {
		expect(getCursorPressProgress(pressAndRelease, 0)).toBe(1);
		expect(getCursorPressProgress(pressAndRelease, 1000 - CURSOR_PRESS_DURATION_MS - 1)).toBe(
			1,
		);
		expect(getCursorPressProgress(pressAndRelease, 1300 + CURSOR_PRESS_DURATION_MS + 1)).toBe(
			1,
		);
	});

	it("eases down before mouse-down instead of after it", () => {
		const halfway = getCursorPressProgress(
			pressAndRelease,
			1000 - CURSOR_PRESS_DURATION_MS / 2,
		);
		expect(halfway).toBeCloseTo(0.5, 5);
		expect(getCursorPressProgress(pressAndRelease, 1000)).toBe(0);
	});

	it("stays pressed while held and eases back after release", () => {
		expect(getCursorPressProgress(pressAndRelease, 1150)).toBe(0);
		expect(getCursorPressProgress(pressAndRelease, 1300)).toBe(0);
		expect(
			getCursorPressProgress(pressAndRelease, 1300 + CURSOR_PRESS_DURATION_MS / 2),
		).toBeCloseTo(0.5, 5);
		expect(getCursorPressProgress(pressAndRelease, 1300 + CURSOR_PRESS_DURATION_MS)).toBe(1);
	});

	it("treats a click without a recorded mouse-up as an instant release", () => {
		const clickOnly = [
			sample(0, 0.2, 0.2),
			sample(500, 0.2, 0.2, "click"),
			sample(5000, 0.2, 0.2),
		];
		expect(getCursorPressProgress(clickOnly, 500)).toBe(0);
		expect(getCursorPressProgress(clickOnly, 500 + CURSOR_PRESS_DURATION_MS)).toBe(1);
		expect(getCursorPressProgress(clickOnly, 3000)).toBe(1);
	});

	it("never jumps up between the two presses of a double click", () => {
		const doubleClick = [
			sample(0, 0.5, 0.5),
			sample(1000, 0.5, 0.5, "click"),
			sample(1060, 0.5, 0.5, "mouseup"),
			sample(1160, 0.5, 0.5, "double-click"),
			sample(1220, 0.5, 0.5, "mouseup"),
		];
		let previous = getCursorPressProgress(doubleClick, 1060);
		for (let timeMs = 1061; timeMs <= 1160; timeMs += 1) {
			const progress = getCursorPressProgress(doubleClick, timeMs);
			expect(Math.abs(progress - previous)).toBeLessThan(0.05);
			previous = progress;
		}
	});

	it("maps progress to a 0.8x pressed size", () => {
		expect(getCursorPressScale([sample(0, 0, 0)], 0)).toBe(1);
		expect(getCursorPressScale([sample(0, 0, 0, "click")], 0)).toBeCloseTo(CURSOR_PRESS_SCALE);
	});
});

describe("getCursorIdleOpacity", () => {
	const delayMs = 1000;
	// Moves until 1 s, rests until 5 s, then moves again.
	const telemetry = [
		sample(0, 0.1, 0.1),
		sample(500, 0.2, 0.2),
		sample(1000, 0.3, 0.3),
		sample(2000, 0.3, 0.3),
		sample(3000, 0.3, 0.3),
		sample(4000, 0.3, 0.3),
		sample(5000, 0.4, 0.4),
		sample(5500, 0.5, 0.5),
	];

	it("keeps the cursor visible while it moves and until the delay passes", () => {
		expect(getCursorIdleOpacity(telemetry, 0, delayMs)).toBe(1);
		expect(getCursorIdleOpacity(telemetry, 1000 + delayMs, delayMs)).toBe(1);
	});

	it("fades out over 400 ms after the delay", () => {
		const midFade = getCursorIdleOpacity(
			telemetry,
			1000 + delayMs + CURSOR_IDLE_FADE_OUT_MS / 2,
			delayMs,
		);
		expect(midFade).toBeCloseTo(0.5, 5);
		expect(
			getCursorIdleOpacity(telemetry, 1000 + delayMs + CURSOR_IDLE_FADE_OUT_MS, delayMs),
		).toBe(0);
		expect(getCursorIdleOpacity(telemetry, 4500, delayMs)).toBe(0);
	});

	it("fades back in during the 250 ms before movement resumes", () => {
		expect(getCursorIdleOpacity(telemetry, 4700, delayMs)).toBe(0);
		expect(getCursorIdleOpacity(telemetry, 4875, delayMs)).toBeCloseTo(0.5, 5);
		expect(getCursorIdleOpacity(telemetry, 5000, delayMs)).toBe(1);
	});

	it("treats clicks as activity even without movement", () => {
		const withClick = [
			sample(0, 0.3, 0.3),
			sample(3000, 0.3, 0.3, "click"),
			sample(3100, 0.3, 0.3, "mouseup"),
		];
		expect(getCursorIdleOpacity(withClick, 2500, delayMs)).toBe(0);
		expect(getCursorIdleOpacity(withClick, 3000, delayMs)).toBe(1);
	});

	it("fades in before the click look-ahead starts moving a hidden cursor", () => {
		// Rests at 0.1 until 3.1 s, then flicks to 0.5 and clicks at 3.2 s. The spring heads
		// for the press from 2.7 s on, before the first movement sample at 3.15 s.
		const flick = [
			...Array.from({ length: 32 }, (_, index) => sample(index * 100, 0.1, 0.1)),
			sample(3150, 0.5, 0.5),
			sample(3200, 0.5, 0.5, "click"),
			sample(3300, 0.5, 0.5, "mouseup"),
		];
		expect(getCursorIdleOpacity(flick, 2400, delayMs)).toBe(0);
		expect(getCursorIdleOpacity(flick, 2700, delayMs)).toBe(1);
		expect(getCursorIdleOpacity(flick, 3000, delayMs)).toBe(1);
	});

	it("never hides sooner than 500 ms", () => {
		expect(getCursorIdleOpacity(telemetry, 1000 + 450, 0)).toBe(1);
	});

	it("ignores sub-pixel jitter", () => {
		const jitter = [sample(0, 0.5, 0.5), sample(2500, 0.5001, 0.5), sample(4000, 0.5, 0.5001)];
		expect(getCursorIdleOpacity(jitter, 3800, delayMs)).toBe(0);
	});
});

describe("getCursorFreezeSourceRanges", () => {
	it("is off at zero seconds", () => {
		expect(
			getCursorFreezeSourceRanges({ seconds: 0, clipRegions: [], sourceEndMs: 10_000 }),
		).toEqual([]);
	});

	it("counts back from the source end without clips", () => {
		expect(
			getCursorFreezeSourceRanges({ seconds: 2, clipRegions: [], sourceEndMs: 10_000 }),
		).toEqual([{ startMs: 8000, endMs: Number.POSITIVE_INFINITY }]);
	});

	it("walks back through clips in output time, applying clip speed", () => {
		const clips: ClipRegion[] = [
			{ id: "a", startMs: 0, endMs: 4000, sourceStartMs: 0, speed: 1 },
			// 1 s of timeline reads 2 s of source.
			{ id: "b", startMs: 4000, endMs: 5000, sourceStartMs: 6000, speed: 2 },
		];
		// 0.5 s from the end lands inside clip b.
		expect(
			getCursorFreezeSourceRanges({ seconds: 0.5, clipRegions: clips, sourceEndMs: 0 }),
		).toEqual([{ startMs: 7000, endMs: 8000 }]);
		// 2 s from the end crosses into clip a.
		expect(
			getCursorFreezeSourceRanges({ seconds: 2, clipRegions: clips, sourceEndMs: 0 }),
		).toEqual([
			{ startMs: 3000, endMs: 4000 },
			{ startMs: 6000, endMs: 8000 },
		]);
	});
});

describe("freezeCursorTelemetryInRanges", () => {
	const telemetry = [
		sample(0, 0, 0),
		sample(1000, 1, 1),
		sample(1500, 0.5, 0.5, "click"),
		sample(2000, 0, 1),
	];
	const positions = (points: CursorTelemetryPoint[]) =>
		points.map((point) => [point.timeMs, Number(point.cx.toFixed(6)), point.cy]);

	it("returns the same telemetry when nothing freezes", () => {
		expect(freezeCursorTelemetryInRanges(telemetry, [])).toBe(telemetry);
		expect(freezeCursorTelemetryInRanges(telemetry, [{ startMs: 2000, endMs: 3000 }])).toBe(
			telemetry,
		);
	});

	it("holds the position from the freeze time and keeps clicks", () => {
		const frozen = freezeCursorTelemetryInRanges(telemetry, [
			{ startMs: 500, endMs: Number.POSITIVE_INFINITY },
		]);
		expect(frozen[0]).toBe(telemetry[0]);
		expect(positions(frozen.slice(1))).toEqual([
			[500, 0.5, 0.5],
			[1000, 0.5, 0.5],
			[1500, 0.5, 0.5],
			[2000, 0.5, 0.5],
		]);
		expect(frozen.find((point) => point.timeMs === 1500)?.interactionType).toBe("click");
	});

	it("leaves footage outside the tail moving when clips are reordered", () => {
		const moving = [0, 1000, 2000, 3000, 4000].map((timeMs) =>
			sample(timeMs, timeMs / 4000, 0),
		);
		// Clip b (source 2000-4000) plays first, clip a (source 0-2000) last.
		const clips: ClipRegion[] = [
			{ id: "b", startMs: 0, endMs: 2000, sourceStartMs: 2000, speed: 1 },
			{ id: "a", startMs: 2000, endMs: 4000, sourceStartMs: 0, speed: 1 },
		];
		const ranges = getCursorFreezeSourceRanges({
			seconds: 1.5,
			clipRegions: clips,
			sourceEndMs: 0,
		});
		expect(ranges).toEqual([{ startMs: 500, endMs: 2000 }]);

		const frozen = freezeCursorTelemetryInRanges(moving, ranges);
		// Clip b starts at source 2000 on the real path, not blending out of the anchor.
		expect(positions(frozen)).toEqual([
			[0, 0, 0],
			[500, 0.125, 0],
			[1000, 0.125, 0],
			[1999, 0.125, 0],
			[2000, 0.5, 0],
			[3000, 0.75, 0],
			[4000, 1, 0],
		]);
	});

	it("freezes a tail that spans clips at the position the tail starts with", () => {
		const moving = [0, 1000, 2000, 3000, 4000].map((timeMs) =>
			sample(timeMs, timeMs / 4000, 0),
		);
		const frozen = freezeCursorTelemetryInRanges(moving, [
			{ startMs: 3500, endMs: 3800 },
			{ startMs: 1200, endMs: 1500 },
		]);
		// Both ranges sit between samples, so each gets its own anchored ends, and the
		// moving footage around the internal cut switches to and from the anchor within 1 ms.
		expect(positions(frozen)).toEqual([
			[0, 0, 0],
			[1000, 0.25, 0],
			[1199, 0.29975, 0],
			[1200, 0.875, 0],
			[1499, 0.875, 0],
			[1500, 0.375, 0],
			[2000, 0.5, 0],
			[3000, 0.75, 0],
			[3500, 0.875, 0],
			[3799, 0.875, 0],
			[3800, 0.95, 0],
			[4000, 1, 0],
		]);
	});

	it("marks where the freeze starts for the cursor spring", () => {
		const moving = [0, 1000, 2000, 3000, 4000].map((timeMs) =>
			sample(timeMs, timeMs / 4000, 0),
		);
		const frozen = freezeCursorTelemetryInRanges(moving, [
			{ startMs: 3500, endMs: 3800 },
			{ startMs: 1200, endMs: 1500 },
		]);
		expect(getCursorFreezeStartMs(frozen, 3500)).toBe(3500);
		expect(getCursorFreezeStartMs(frozen, 3798.5)).toBe(3500);
		// The later part of the tail reads earlier footage but holds the same freeze.
		expect(getCursorFreezeStartMs(frozen, 1200)).toBe(3500);
		expect(getCursorFreezeStartMs(frozen, 1498.5)).toBe(3500);
		for (const timeMs of [0, 1199.5, 1500, 2500, 3499, 3800, 4500]) {
			expect(getCursorFreezeStartMs(frozen, timeMs)).toBeNull();
		}
		expect(getCursorFreezeStartMs(moving, 3600)).toBeNull();
	});

	it("keeps the freeze past the last sample when the tail runs to the end", () => {
		const frozen = freezeCursorTelemetryInRanges(telemetry, [
			{ startMs: 500, endMs: Number.POSITIVE_INFINITY },
		]);
		expect(getCursorFreezeStartMs(frozen, 499)).toBeNull();
		expect(getCursorFreezeStartMs(frozen, 500)).toBe(500);
		expect(getCursorFreezeStartMs(frozen, 5000)).toBe(500);
	});
});

describe("freezeCursorTelemetryInRanges with a telemetry gap", () => {
	it("anchors where the cursor spring holds across the gap", () => {
		// 33 ms sampling, then a 1 s sampler stall during which the cursor jumped.
		const before = Array.from({ length: 31 }, (_, index) => sample(index * 33, 0.2, 0));
		const telemetry = [...before, sample(2000, 0.8, 0), sample(2033, 0.8, 0)];
		const frozen = freezeCursorTelemetryInRanges(telemetry, [
			{ startMs: 1500, endMs: Number.POSITIVE_INFINITY },
		]);
		expect(frozen.filter((point) => point.timeMs >= 1500).map((point) => point.cx)).toEqual([
			0.2, 0.2, 0.2,
		]);
	});
});

describe("setting normalization", () => {
	it("clamps the idle delay and falls back for old projects", () => {
		expect(normalizeCursorHideWhenIdleDelayMs(undefined)).toBe(2000);
		expect(normalizeCursorHideWhenIdleDelayMs(100)).toBe(500);
		expect(normalizeCursorHideWhenIdleDelayMs(60_000)).toBe(5000);
	});

	it("clamps the end freeze and defaults to off", () => {
		expect(normalizeCursorFreezeAtEndSeconds(undefined)).toBe(0);
		expect(normalizeCursorFreezeAtEndSeconds(-1)).toBe(0);
		expect(normalizeCursorFreezeAtEndSeconds(99)).toBe(5);
	});
});
