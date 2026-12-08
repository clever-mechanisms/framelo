import { describe, expect, it } from "vitest";
import {
	CURSOR_MOTION_PRESETS,
	type CursorMotionPresetId,
} from "@/lib/scene/cursor/cursorMotionPresets";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { interpolateCursorPosition } from "@/lib/scene/model/cursorPosition";
import { getCursorSpringConfig } from "../camera/motionSmoothing";
import {
	CURSOR_TELEMETRY_GAP_HOLD_MS,
	getCursorProfileSpringConfig,
	getCursorSpringLagMs,
	getCursorSpringProfile,
	resolveCursorMotionTarget,
} from "./cursorMotion";
import { freezeCursorTelemetryInRanges } from "./cursorVisibility";
import { SmoothedCursorState } from "./smoothedCursorState";

const SAMPLE_INTERVAL_MS = 33;

function presetTuning(id: CursorMotionPresetId) {
	const preset = CURSOR_MOTION_PRESETS[id];
	return {
		smoothingFactor: preset.cursorSmoothing,
		trailLength: 0,
		springTuning: {
			stiffnessMultiplier: preset.cursorSpringStiffnessMultiplier,
			dampingMultiplier: preset.cursorSpringDampingMultiplier,
			massMultiplier: preset.cursorSpringMassMultiplier,
		},
	};
}

function buildPath(durationMs: number, position: (timeMs: number) => number) {
	const samples: CursorTelemetryPoint[] = [];
	for (let timeMs = 0; timeMs <= durationMs; timeMs += SAMPLE_INTERVAL_MS) {
		samples.push({ timeMs, cx: position(timeMs), cy: 0.5, interactionType: "move" });
	}
	return samples;
}

/** Drives the cursor state like PixiCursorOverlay.update does for each rendered frame. */
function simulate(
	samples: CursorTelemetryPoint[],
	fps: number,
	endMs: number,
	config: ReturnType<typeof presetTuning>,
	withMotion: boolean,
) {
	const state = new SmoothedCursorState(config);
	const frames: Array<{ timeMs: number; x: number; rawX: number }> = [];
	for (let frame = 0; frame * (1000 / fps) <= endMs; frame += 1) {
		const timeMs = frame * (1000 / fps);
		const raw = interpolateCursorPosition(samples, timeMs);
		if (!raw) throw new Error("missing telemetry");
		state.update(raw.cx, raw.cy, timeMs, withMotion ? { samples } : undefined);
		frames.push({ timeMs, x: state.x, rawX: raw.cx });
	}
	return frames;
}

/** Average distance the smoothed cursor trails the raw path, in ms of travel. */
function measureSteadyLagMs(
	fps: number,
	config: ReturnType<typeof presetTuning>,
	withMotion: boolean,
) {
	const velocity = 0.2;
	const samples = buildPath(4000, (timeMs) => 0.1 + (velocity * timeMs) / 1000);
	const lags = simulate(samples, fps, 3000, config, withMotion)
		.filter((frame) => frame.timeMs >= 1500 && frame.timeMs <= 2500)
		.map((frame) => ((frame.rawX - frame.x) / velocity) * 1000);
	return lags.reduce((sum, lag) => sum + lag, 0) / lags.length;
}

function smoothstep(progress: number) {
	const clamped = Math.min(1, Math.max(0, progress));
	return clamped * clamped * (3 - 2 * clamped);
}

describe("cursor lag cancellation", () => {
	it("measures the spring lag that smoothing used to add at default settings", () => {
		const defaults = presetTuning("focused");
		expect(measureSteadyLagMs(60, defaults, false)).toBeCloseTo(90.6, 0);
		expect(measureSteadyLagMs(30, defaults, false)).toBeCloseTo(82.3, 0);
	});

	it.each([
		["focused", 60],
		["focused", 30],
		["smooth", 60],
		["smooth", 30],
	] as const)("keeps the %s preset on the raw path at %i fps", (presetId, fps) => {
		expect(Math.abs(measureSteadyLagMs(fps, presetTuning(presetId), true))).toBeLessThan(1);
	});

	it("keeps the maximum smoothing on the raw path", () => {
		const config = { ...presetTuning("focused"), smoothingFactor: 2 };
		expect(measureSteadyLagMs(60, config, false)).toBeGreaterThan(200);
		expect(Math.abs(measureSteadyLagMs(60, config, true))).toBeLessThan(1);
	});

	it("tracks an eased move much closer without adding overshoot", () => {
		const samples = buildPath(2000, (timeMs) => 0.2 + 0.4 * smoothstep((timeMs - 500) / 400));
		const config = presetTuning("focused");
		const rmsError = (withMotion: boolean) => {
			const frames = simulate(samples, 60, 2000, config, withMotion).filter(
				(frame) => frame.timeMs >= 450 && frame.timeMs <= 1300,
			);
			return Math.sqrt(
				frames.reduce((sum, frame) => sum + (frame.x - frame.rawX) ** 2, 0) / frames.length,
			);
		};
		const maxX = (withMotion: boolean) =>
			Math.max(...simulate(samples, 60, 2000, config, withMotion).map((frame) => frame.x));

		expect(rmsError(true)).toBeLessThan(rmsError(false) * 0.2);
		expect(maxX(true)).toBeLessThanOrEqual(maxX(false) + 0.0005);
	});

	it("leaves smoothing-off rendering on the raw path", () => {
		const samples = buildPath(1000, (timeMs) => 0.1 + timeMs / 2000);
		const frames = simulate(
			samples,
			60,
			900,
			{ ...presetTuning("focused"), smoothingFactor: 0 },
			true,
		);
		for (const frame of frames) {
			expect(frame.x).toBeCloseTo(frame.rawX, 10);
		}
	});
});

describe("cursor click look-ahead", () => {
	it("lands on the press position by the time of the click", () => {
		const samples = buildPath(2000, (timeMs) => 0.2 + 0.4 * smoothstep((timeMs - 600) / 380));
		samples.push({ timeMs: 1000, cx: 0.6, cy: 0.5, interactionType: "click" });
		samples.sort((a, b) => a.timeMs - b.timeMs);
		const distanceAtPress = (fps: number, withMotion: boolean) => {
			const frame = simulate(samples, fps, 1000, presetTuning("focused"), withMotion).at(-1);
			return Math.abs((frame?.x ?? 0) - 0.6);
		};

		expect(distanceAtPress(60, false)).toBeGreaterThan(0.04);
		expect(distanceAtPress(60, true)).toBeLessThan(0.001);
		expect(distanceAtPress(30, true)).toBeLessThan(0.001);
	});

	it("aims at the next press only inside the 500 ms window", () => {
		const samples = buildPath(2000, () => 0.1).map((sample) => ({ ...sample, cy: 0.1 }));
		samples.push({ timeMs: 1000, cx: 0.8, cy: 0.7, interactionType: "click" });
		samples.sort((a, b) => a.timeMs - b.timeMs);
		const base = getCursorSpringConfig(0.67);

		expect(resolveCursorMotionTarget(samples, 400, 16, base, null)).toMatchObject({
			cx: 0.1,
			cy: 0.1,
		});
		expect(resolveCursorMotionTarget(samples, 600, 16, base, null)).toMatchObject({
			cx: 0.8,
			cy: 0.7,
		});
		expect(resolveCursorMotionTarget(samples, 1100, 16, base, null)).toMatchObject({
			cx: 0.1,
			cy: 0.1,
		});
	});
});

describe("getCursorSpringProfile", () => {
	const samples: CursorTelemetryPoint[] = [
		{ timeMs: 0, cx: 0.1, cy: 0.1, interactionType: "move" },
		{ timeMs: 1000, cx: 0.2, cy: 0.2, interactionType: "click" },
		{ timeMs: 1400, cx: 0.4, cy: 0.2, interactionType: "mouseup" },
		{ timeMs: 3000, cx: 0.5, cy: 0.5, interactionType: "right-click" },
		{ timeMs: 3100, cx: 0.5, cy: 0.5, interactionType: "mouseup" },
	];

	it("switches to the click spring shortly before a press", () => {
		expect(getCursorSpringProfile(samples, 700)).toBe("default");
		expect(getCursorSpringProfile(samples, 850)).toBe("click");
		expect(getCursorSpringProfile(samples, 2900)).toBe("click");
	});

	it("uses the drag spring while the primary button is held", () => {
		expect(getCursorSpringProfile(samples, 1000)).toBe("drag");
		expect(getCursorSpringProfile(samples, 1300)).toBe("drag");
		expect(getCursorSpringProfile(samples, 1400)).toBe("default");
		expect(getCursorSpringProfile(samples, 3050)).toBe("default");
	});

	it("does not anticipate mouse-up events", () => {
		expect(getCursorSpringProfile(samples, 1350)).toBe("drag");
	});

	it("sees presses appended to the same telemetry array", () => {
		const live: CursorTelemetryPoint[] = [{ timeMs: 0, cx: 0.1, cy: 0.1 }];
		expect(getCursorSpringProfile(live, 50)).toBe("default");
		live.push({ timeMs: 100, cx: 0.1, cy: 0.1, interactionType: "click" });
		expect(getCursorSpringProfile(live, 50)).toBe("click");
	});
});

describe("cursor spring profiles", () => {
	it("derives the lag from damping over stiffness", () => {
		expect(getCursorSpringLagMs({ stiffness: 530, damping: 40 })).toBeCloseTo(75.47, 2);
		expect(getCursorSpringLagMs({ stiffness: 0, damping: 40 })).toBe(0);
	});

	it("stiffens soft springs for clicks and drags but keeps stiffer user springs", () => {
		const soft = getCursorSpringConfig(1.5);
		expect(getCursorProfileSpringConfig(soft, "click")).toMatchObject({
			stiffness: 530,
			damping: 40,
			mass: 1,
			restDelta: soft.restDelta,
		});
		expect(getCursorProfileSpringConfig(soft, "drag")).toMatchObject({ stiffness: 1000 });
		expect(getCursorProfileSpringConfig(soft, "default")).toBe(soft);

		const stiff = { stiffness: 2000, damping: 40, mass: 1 };
		expect(getCursorProfileSpringConfig(stiff, "click")).toBe(stiff);
	});

	it("eases the lead toward a new profile instead of jumping", () => {
		const samples: CursorTelemetryPoint[] = [
			{ timeMs: 0, cx: 0.1, cy: 0.1 },
			{ timeMs: 1000, cx: 0.1, cy: 0.1, interactionType: "click" },
		];
		const base = getCursorSpringConfig(0.67);
		const baseLag = getCursorSpringLagMs(base);
		const target = resolveCursorMotionTarget(samples, 900, 1000 / 60, base, baseLag);
		expect(target?.springConfig.stiffness).toBe(530);
		expect(target?.leadMs).toBeLessThan(baseLag);
		expect(target?.leadMs).toBeGreaterThan(
			getCursorSpringLagMs({ stiffness: 530, damping: 40 }),
		);
	});
});

describe("cursor telemetry gaps", () => {
	const samples: CursorTelemetryPoint[] = [
		{ timeMs: 0, cx: 0.1, cy: 0.2 },
		{ timeMs: 33, cx: 0.1, cy: 0.2 },
		{ timeMs: 633, cx: 0.9, cy: 0.8 },
		{ timeMs: 666, cx: 0.9, cy: 0.8 },
	];

	it("holds the last sample across a gap instead of gliding", () => {
		expect(interpolateCursorPosition(samples, 333)).toEqual({ cx: 0.5, cy: 0.5 });
		expect(interpolateCursorPosition(samples, 333, CURSOR_TELEMETRY_GAP_HOLD_MS)).toEqual({
			cx: 0.1,
			cy: 0.2,
		});
		expect(interpolateCursorPosition(samples, 650, CURSOR_TELEMETRY_GAP_HOLD_MS)).toEqual({
			cx: 0.9,
			cy: 0.8,
		});
	});

	it("aims the spring at the held position during the gap", () => {
		const target = resolveCursorMotionTarget(
			samples,
			300,
			16,
			getCursorSpringConfig(0.67),
			null,
		);
		expect(target).toMatchObject({ cx: 0.1, cy: 0.2 });
	});

	it("keeps gliding through uniformly sparse telemetry such as a looped cursor path", () => {
		const sparse: CursorTelemetryPoint[] = [0, 200, 400, 600, 800].map((timeMs) => ({
			timeMs,
			cx: 0.1 + timeMs / 1000,
			cy: 0.5,
		}));
		const target = resolveCursorMotionTarget(
			sparse,
			300,
			16,
			{ stiffness: 1000, damping: 1, mass: 1 },
			null,
		);
		expect(target?.cx).toBeGreaterThan(0.39);
		expect(target?.cx).toBeLessThan(0.41);
	});
});

describe("cursor spring in the end freeze", () => {
	// A steady sweep that is still moving when the freeze starts.
	const FREEZE_START_MS = 1500;
	const moving = buildPath(3000, (timeMs) => 0.1 + (0.3 * timeMs) / 1000);
	const frozen = freezeCursorTelemetryInRanges(moving, [
		{ startMs: FREEZE_START_MS, endMs: Number.POSITIVE_INFINITY },
	]);
	const heldPosition = (fps: number, presetId: CursorMotionPresetId = "focused") => {
		const frames = simulate(frozen, fps, 3000, presetTuning(presetId), true);
		const entry = frames.findIndex((frame) => frame.timeMs >= FREEZE_START_MS);
		return { frames, entry, x: frames[entry].x };
	};

	it.each([
		["focused", 60],
		["focused", 30],
		["smooth", 60],
		["smooth", 30],
	] as const)("holds the %s cursor exactly still from the freeze start at %i fps", (presetId, fps) => {
		const { frames, entry, x } = heldPosition(fps, presetId);
		for (const frame of frames.slice(entry)) {
			expect(frame.x).toBe(x);
		}
	});

	it("stops where the smoothed cursor is at the freeze start, without a jump", () => {
		const { frames, entry, x } = heldPosition(60);
		// Still short of the anchor: the cursor stops mid-approach instead of settling on.
		expect(x).toBeLessThan(frames[entry].rawX);
		// The frame that enters the freeze moves no further than the frames before it.
		const entryStep = Math.abs(x - frames[entry - 1].x);
		expect(entryStep).toBeLessThanOrEqual(Math.abs(frames[entry - 1].x - frames[entry - 2].x));
		// The spring is stepped to the freeze start itself, so the frame rate barely matters.
		expect(Math.abs(heldPosition(30).x - x)).toBeLessThan(0.0005);
		expect(Math.abs(heldPosition(144).x - x)).toBeLessThan(0.0005);
	});

	it("lands a seek into the freeze where playback stopped", () => {
		const { x } = heldPosition(60);
		const state = new SmoothedCursorState(presetTuning("focused"));
		const raw = interpolateCursorPosition(frozen, 2200);
		if (!raw) throw new Error("missing telemetry");
		state.snap(raw.cx, raw.cy, 2200, { samples: frozen });
		expect(Math.abs(state.x - x)).toBeLessThan(0.0005);
	});

	it("keeps holding through cuts and snaps inside the freeze, and moves again after it", () => {
		const state = new SmoothedCursorState(presetTuning("focused"));
		const motion = { samples: frozen };
		for (let timeMs = 0; timeMs <= 1600; timeMs += 1000 / 60) {
			const raw = interpolateCursorPosition(frozen, timeMs);
			if (!raw) throw new Error("missing telemetry");
			state.update(raw.cx, raw.cy, timeMs, motion);
		}
		const held = state.x;
		expect(state.isHoldingFreeze).toBe(true);
		state.update(0.9, 0.5, 2400, motion);
		state.snap(0.9, 0.5, 1800, motion);
		state.update(0.9, 0.5, 1700, motion);
		expect(state.x).toBe(held);

		state.snap(0.25, 0.5, 500, motion);
		expect(state.isHoldingFreeze).toBe(false);
		expect(state.x).toBe(0.25);
	});
});
