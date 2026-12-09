import { describe, expect, it } from "vitest";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { ZOOM_DEPTH_SCALES, type ZoomRegion } from "@/lib/scene/model/zoom";
import { createCameraDriver, SpringCameraDriver, TimelineCameraDriver } from "./cameraDriver";
import { SpringMassDamper } from "./springMassDamper";
import { buildCursorClusters } from "./zoomCursorClusters";
import {
	CAP_SCREEN_MOVEMENT_SPRING,
	DEFAULT_CAMERA_SPRING_MULTIPLIERS,
	focusToTravelCenter,
	getZoomSpringTimeScale,
	normalizeZoomEngine,
	resolveZoomTimelineSpring,
	snapToEdges,
	travelCenterToFocus,
	ZOOM_TIMELINE_STEP_MS,
	ZoomTimeline,
	type ZoomTimelineSettings,
} from "./zoomTimeline";

function region(
	id: string,
	startMs: number,
	endMs: number,
	overrides: Partial<ZoomRegion> = {},
): ZoomRegion {
	return {
		id,
		startMs,
		endMs,
		depth: 3,
		focus: { cx: 0.5, cy: 0.5 },
		mode: "manual",
		...overrides,
	};
}

function timeline(settings: Partial<ZoomTimelineSettings> & { zoomRegions: ZoomRegion[] }) {
	return new ZoomTimeline({ zoomInDurationMs: 200, zoomOutDurationMs: 200, ...settings });
}

const FRAME_60 = 1000 / 60;

function frameTimes(durationMs: number, frameMs: number) {
	const times: number[] = [];
	for (let t = 0; t <= durationMs; t += frameMs) times.push(t);
	return times;
}

describe("ZoomTimeline", () => {
	it("stays at identity without zooms and does no precompute work", () => {
		const camera = timeline({ zoomRegions: [] });
		for (const t of [0, 1000, 60_000, Number.NaN, -5]) {
			expect(camera.sample(t)).toEqual({
				amount: 1,
				centerX: 0.5,
				centerY: 0.5,
				activity: 0,
			});
		}
		expect(camera.precomputedSteps).toBe(1);
	});

	it("samples identically whether played in order, scrubbed or sampled at another frame rate", () => {
		const zoomRegions = [
			region("a", 500, 2500, { depth: 4, focus: { cx: 0.8, cy: 0.2 } }),
			region("b", 3000, 5000, { mode: "auto" }),
		];
		const cursorTelemetry: CursorTelemetryPoint[] = frameTimes(6000, 50).map((timeMs) => ({
			timeMs,
			cx: 0.2 + 0.6 * (timeMs / 6000),
			cy: 0.7 - 0.4 * (timeMs / 6000),
		}));
		const played = timeline({ zoomRegions, cursorTelemetry });
		const playedSamples = frameTimes(6000, FRAME_60).map((t) => played.sample(t));

		const scrubbed = timeline({ zoomRegions, cursorTelemetry });
		const order = frameTimes(6000, FRAME_60)
			.map((t, index) => ({ t, index }))
			.reverse();
		const scrubbedSamples: ReturnType<ZoomTimeline["sample"]>[] = [];
		for (const { t, index } of order) scrubbedSamples[index] = scrubbed.sample(t);
		expect(scrubbedSamples).toEqual(playedSamples);

		// A 30 fps export reads the very same camera at its frame times.
		const at30 = timeline({ zoomRegions, cursorTelemetry });
		for (const t of frameTimes(6000, 1000 / 30)) {
			expect(at30.sample(t)).toEqual(played.sample(t));
		}
	});

	it("is built from settings only when the project uses the timeline engine", () => {
		expect(createCameraDriver({ zoomRegions: [] })).toBeInstanceOf(SpringCameraDriver);
		expect(createCameraDriver({ zoomEngine: "legacy", zoomRegions: [] })).toBeInstanceOf(
			SpringCameraDriver,
		);
		expect(createCameraDriver({ zoomEngine: "timeline", zoomRegions: [] })).toBeInstanceOf(
			TimelineCameraDriver,
		);
	});

	it("keeps the viewport inside the recording and the amount at or above 1", () => {
		const camera = timeline({
			zoomRegions: [
				region("a", 100, 900, { depth: 6, focus: { cx: 0, cy: 1 } }),
				region("b", 950, 1500, { depth: 6, focus: { cx: 1, cy: 0 } }),
			],
			cameraSpringDampingMultiplier: 0.25,
		});
		for (const t of frameTimes(5000, 4)) {
			const sample = camera.sample(t);
			expect(sample.amount).toBeGreaterThanOrEqual(1);
			for (const center of [sample.centerX, sample.centerY]) {
				expect(center).toBeGreaterThanOrEqual(0);
				expect(center).toBeLessThanOrEqual(1);
				// Visible content window [c - c/a, c + (1 - c)/a] stays within [0, 1].
				expect(center - center / sample.amount).toBeGreaterThanOrEqual(-1e-9);
				expect(center + (1 - center) / sample.amount).toBeLessThanOrEqual(1 + 1e-9);
			}
			expect(sample.activity).toBeGreaterThanOrEqual(0);
			expect(sample.activity).toBeLessThanOrEqual(1);
		}
	});

	it("launches a corner zoom already aimed at its focus (pre-aim)", () => {
		const focus = { cx: 0.85, cy: 0.15 };
		const camera = timeline({ zoomRegions: [region("a", 1000, 3000, { focus })] });
		const target = {
			x: focusToTravelCenter(focus.cx, ZOOM_DEPTH_SCALES[3]),
			y: focusToTravelCenter(focus.cy, ZOOM_DEPTH_SCALES[3]),
		};
		// The first step after the start already uses the target center.
		const first = camera.sample(1000 + ZOOM_TIMELINE_STEP_MS);
		expect(first.amount).toBeGreaterThan(1);
		expect(first.centerX).toBeCloseTo(target.x, 5);
		expect(first.centerY).toBeCloseTo(target.y, 5);
		// Before the zoom starts nothing moves.
		expect(camera.sample(999)).toMatchObject({ amount: 1, activity: 0 });
	});

	it("settles on the manual framing and zooms back out to identity", () => {
		const focus = { cx: 0.7, cy: 0.4 };
		const camera = timeline({ zoomRegions: [region("a", 0, 4000, { focus })] });
		const held = camera.sample(3900);
		expect(held.amount).toBeCloseTo(ZOOM_DEPTH_SCALES[3], 3);
		expect(held.activity).toBeCloseTo(1, 3);
		expect(travelCenterToFocus(held.centerX, held.amount)).toBeCloseTo(focus.cx, 3);
		expect(travelCenterToFocus(held.centerY, held.amount)).toBeCloseTo(focus.cy, 3);

		const after = camera.sample(8000);
		expect(after.amount).toBeCloseTo(1, 4);
		expect(after.activity).toBeCloseTo(0, 4);
		// Once at rest after the last zoom the precompute stops; far samples cost nothing.
		const steps = camera.precomputedSteps;
		expect(camera.sample(10 * 60 * 60 * 1000)).toEqual(camera.sample(9000));
		expect(camera.precomputedSteps).toBe(steps);
	});

	it("moves continuously across zoom boundaries (no per-step jumps)", () => {
		const camera = timeline({
			zoomRegions: [
				region("a", 200, 1200, { depth: 5, focus: { cx: 0.2, cy: 0.2 } }),
				region("b", 1200, 2500, { depth: 2, focus: { cx: 0.9, cy: 0.8 } }),
			],
		});
		let previous = camera.sample(0);
		for (let t = ZOOM_TIMELINE_STEP_MS; t < 5000; t += ZOOM_TIMELINE_STEP_MS) {
			const sample = camera.sample(t);
			expect(Math.abs(sample.amount - previous.amount)).toBeLessThan(0.1);
			previous = sample;
		}
	});

	it("glides between nearby zooms when connected, zooms out in between otherwise", () => {
		const zoomRegions = [region("a", 0, 2000), region("b", 3000, 5000)];
		const glided = timeline({ zoomRegions, connectZooms: true });
		const separate = timeline({ zoomRegions, connectZooms: false });
		expect(glided.sample(2900).amount).toBeCloseTo(ZOOM_DEPTH_SCALES[3], 2);
		expect(separate.sample(2900).amount).toBeLessThan(1.1);
	});

	it("does not glide across gaps longer than the legacy chaining gap", () => {
		const camera = timeline({
			zoomRegions: [region("a", 0, 2000), region("b", 4000, 5000)],
			connectZooms: true,
		});
		expect(camera.sample(3900).amount).toBeLessThan(1.05);
	});

	it("avoids 1-frame teleportation on 1ms linked gaps by falling through to spring transitions", () => {
		const camera = timeline({
			zoomRegions: [
				region("a", 0, 1500, { mode: "manual", focus: { cx: 0.1, cy: 0.1 }, depth: 4 }),
				region("b", 1501, 3000, { mode: "manual", focus: { cx: 0.9, cy: 0.9 }, depth: 2 }),
			],
			connectZooms: true,
		});
		const before = camera.sample(1500);
		const after = camera.sample(1500 + ZOOM_TIMELINE_STEP_MS);
		expect(Math.abs(after.centerX - before.centerX)).toBeLessThan(0.15);
		expect(Math.abs(after.amount - before.amount)).toBeLessThan(0.15);
	});

	it("follows the cursor through clusters, in cursor time mapped through clips", () => {
		// The clip plays source 10-20 s at timeline 0-10 s.
		const clipRegions: ClipRegion[] = [
			{ id: "c", startMs: 0, endMs: 10_000, sourceStartMs: 10_000, speed: 1 },
		];
		const cursorTelemetry: CursorTelemetryPoint[] = [
			{ timeMs: 0, cx: 0.1, cy: 0.1 },
			{ timeMs: 10_000, cx: 0.9, cy: 0.9 },
			{ timeMs: 12_000, cx: 0.9, cy: 0.9 },
			{ timeMs: 13_000, cx: 0.1, cy: 0.9 },
		];
		const camera = timeline({
			zoomRegions: [region("a", 500, 6000, { mode: "auto", focus: { cx: 0.5, cy: 0.5 } })],
			cursorTelemetry,
			clipRegions,
		});
		// Timeline 2.5 s = source 12.5 s: the cursor sits bottom-right -> flush right/bottom.
		const early = camera.sample(2500);
		expect(early.centerX).toBeCloseTo(snapToEdges(0.9, 0.25), 3);
		expect(early.centerY).toBeCloseTo(1, 3);
		// Source 13 s: the cursor jumped left, outside the cluster, so the camera re-aims.
		const late = camera.sample(5500);
		expect(late.centerX).toBeCloseTo(0, 3);
		expect(late.centerY).toBeCloseTo(1, 3);
	});

	it("maps cursor time through sped-up clips", () => {
		// 2x clip: timeline 0-5 s plays source 0-10 s.
		const clipRegions: ClipRegion[] = [
			{ id: "fast", startMs: 0, endMs: 5000, sourceStartMs: 0, speed: 2 },
		];
		const cursorTelemetry: CursorTelemetryPoint[] = [
			{ timeMs: 0, cx: 0.1, cy: 0.5 },
			{ timeMs: 8000, cx: 0.95, cy: 0.5 },
		];
		const camera = timeline({
			zoomRegions: [region("a", 100, 5000, { mode: "auto" })],
			cursorTelemetry,
			clipRegions,
		});
		// Timeline 3.5 s = source 7 s: still on the left.
		expect(camera.sample(3500).centerX).toBeCloseTo(0, 3);
		// Timeline 4.9 s = source 9.8 s: the 8 s move to the right edge has landed.
		expect(camera.sample(4900).centerX).toBeGreaterThan(0.9);
	});

	it("keeps every zoom on its spot in classic mode", () => {
		const cursorTelemetry: CursorTelemetryPoint[] = [{ timeMs: 0, cx: 0.95, cy: 0.95 }];
		const focus = { cx: 0.3, cy: 0.6 };
		const camera = timeline({
			zoomRegions: [region("a", 0, 3000, { mode: "auto", focus })],
			cursorTelemetry,
			zoomClassicMode: true,
		});
		const sample = camera.sample(2500);
		expect(travelCenterToFocus(sample.centerX, sample.amount)).toBeCloseTo(focus.cx, 3);
	});

	it("uses the region's focus for auto zooms without cursor data", () => {
		const focus = { cx: 0.3, cy: 0.7 };
		const camera = timeline({ zoomRegions: [region("a", 0, 3000, { mode: "auto", focus })] });
		const sample = camera.sample(2500);
		expect(travelCenterToFocus(sample.centerX, sample.amount)).toBeCloseTo(focus.cx, 3);
		expect(travelCenterToFocus(sample.centerY, sample.amount)).toBeCloseTo(focus.cy, 3);
	});

	it("aims at cropped content: the cursor maps into crop space", () => {
		const camera = timeline({
			zoomRegions: [region("a", 0, 3000, { mode: "auto" })],
			cursorTelemetry: [{ timeMs: 0, cx: 0.55, cy: 0.5 }],
			cropRegion: { x: 0.5, y: 0, width: 0.5, height: 1 },
		});
		// Raw 0.55 is 10 % into the right-half crop, inside the left edge band.
		expect(camera.sample(2500).centerX).toBeCloseTo(0, 4);
	});

	it("survives hostile cursor data and degenerate regions", () => {
		const camera = timeline({
			zoomRegions: [
				region("nan", Number.NaN, 1000),
				region("empty", 500, 500),
				region("ok", 100, 2000, { mode: "auto" }),
			],
			cursorTelemetry: [
				{ timeMs: Number.NaN, cx: 0.5, cy: 0.5 },
				{ timeMs: 200, cx: Number.POSITIVE_INFINITY, cy: 0.2 },
				{ timeMs: 300, cx: 0.4, cy: Number.NaN },
				{ timeMs: 400, cx: 0.6, cy: 0.6 },
			],
		});
		for (const t of frameTimes(4000, 7)) {
			const sample = camera.sample(t);
			for (const value of Object.values(sample)) expect(Number.isFinite(value)).toBe(true);
		}
	});
});

describe("buildCursorClusters", () => {
	const points = (coords: Array<[number, number, number]>): CursorTelemetryPoint[] =>
		coords.map(([timeMs, cx, cy]) => ({ timeMs, cx, cy }));

	it("keeps movement inside the dead-zone box in one cluster", () => {
		const clusters = buildCursorClusters(
			points([
				[0, 0.4, 0.4],
				[100, 0.5, 0.5],
				[200, 0.6, 0.6],
			]),
			true,
			0,
			1000,
			2,
			null,
		);
		expect(clusters).toHaveLength(1);
	});

	it("starts a new cluster when the cursor leaves the box", () => {
		const clusters = buildCursorClusters(
			points([
				[0, 0.1, 0.5],
				[100, 0.2, 0.5],
				[200, 0.9, 0.5],
			]),
			true,
			0,
			1000,
			2,
			null,
		);
		expect(clusters.map((cluster) => cluster.startTimeMs)).toEqual([0, 200]);
	});

	it("starts from the last position before the zoom and falls back to the next one", () => {
		const telemetry = points([
			[0, 0.2, 0.2],
			[5000, 0.8, 0.8],
		]);
		expect(buildCursorClusters(telemetry, true, 1000, 2000, 2, null)).toEqual([
			{ minX: 0.2, maxX: 0.2, minY: 0.2, maxY: 0.2, startTimeMs: 0 },
		]);
		expect(buildCursorClusters(points([[5000, 0.8, 0.8]]), true, 1000, 2000, 2, null)).toEqual([
			{ minX: 0.8, maxX: 0.8, minY: 0.8, maxY: 0.8, startTimeMs: 5000 },
		]);
	});

	it("scans unsorted telemetry in array order", () => {
		const sorted = points([
			[0, 0.1, 0.1],
			[100, 0.15, 0.1],
			[200, 0.9, 0.9],
			[300, 0.92, 0.9],
		]);
		// The start position (t = 0) leads, then 0.92/0.9 cluster, then 0.15/0.1.
		expect(buildCursorClusters([...sorted].reverse(), false, 0, 1000, 2, null)).toHaveLength(3);
		expect(buildCursorClusters(sorted, true, 0, 1000, 2, null)).toHaveLength(2);
	});
});

describe("zoom timeline geometry", () => {
	it("snaps the outer quarter to the edges", () => {
		expect(snapToEdges(0.1, 0.25)).toBe(0);
		expect(snapToEdges(0.9, 0.25)).toBe(1);
		expect(snapToEdges(0.5, 0.25)).toBeCloseTo(0.5, 3);
		expect(snapToEdges(0.3, 0)).toBe(0.3);
	});

	it("converts between Framelo focus and travel center", () => {
		for (const amount of [1.5, 2, 3.5, 5]) {
			const lo = 1 / (2 * amount);
			for (const focus of [lo, lo + (1 - 2 * lo) * 0.3, 0.5, 1 - lo]) {
				expect(travelCenterToFocus(focusToTravelCenter(focus, amount), amount)).toBeCloseTo(
					focus,
					9,
				);
			}
		}
		expect(focusToTravelCenter(0, 2)).toBe(0);
		expect(focusToTravelCenter(1, 2)).toBe(1);
		expect(focusToTravelCenter(0.9, 1)).toBe(0.5);
	});
});

describe("zoom timeline spring", () => {
	it("maps Framelo's default camera multipliers onto Cap's spring exactly", () => {
		expect(
			resolveZoomTimelineSpring({
				cameraSpringStiffnessMultiplier: DEFAULT_CAMERA_SPRING_MULTIPLIERS.stiffness,
				cameraSpringDampingMultiplier: DEFAULT_CAMERA_SPRING_MULTIPLIERS.damping,
				cameraSpringMassMultiplier: DEFAULT_CAMERA_SPRING_MULTIPLIERS.mass,
			}),
		).toEqual({
			tension: CAP_SCREEN_MOVEMENT_SPRING.stiffness,
			friction: CAP_SCREEN_MOVEMENT_SPRING.damping,
			mass: CAP_SCREEN_MOVEMENT_SPRING.mass,
		});
		expect(resolveZoomTimelineSpring({})).toEqual({ tension: 200, friction: 40, mass: 2.25 });
	});

	it("scales the Cap spring by the multipliers relative to their defaults", () => {
		const spring = resolveZoomTimelineSpring({
			cameraSpringStiffnessMultiplier: 2,
			cameraSpringDampingMultiplier: 1.13 * 0.5,
			cameraSpringMassMultiplier: 9,
		});
		expect(spring.tension).toBeCloseTo(400, 9);
		expect(spring.friction).toBeCloseTo(20, 9);
		expect(spring.mass).toBeCloseTo((2.25 * 3) / 1.12, 9);
	});

	it("stretches the spring in time for longer zoom durations, keeping its damping ratio", () => {
		expect(getZoomSpringTimeScale(200)).toBe(1);
		expect(getZoomSpringTimeScale(undefined)).toBe(1);
		expect(getZoomSpringTimeScale(1522.575)).toBeGreaterThan(3);
		expect(getZoomSpringTimeScale(60)).toBeCloseTo(1 - 140 / 600, 9);
		expect(getZoomSpringTimeScale(-1000)).toBe(0.25);
		const fast = resolveZoomTimelineSpring({}, 1);
		const slow = resolveZoomTimelineSpring({}, 2);
		const ratio = (s: typeof fast) => s.friction / (2 * Math.sqrt(s.tension * s.mass));
		expect(ratio(slow)).toBeCloseTo(ratio(fast), 9);
		expect(slow.tension).toBeCloseTo(fast.tension / 4, 9);

		// The Smooth preset takes visibly longer to reach full zoom than Focused.
		const reach = (durationMs: number) => {
			const camera = new ZoomTimeline({
				zoomRegions: [region("a", 0, 10_000)],
				zoomInDurationMs: durationMs,
			});
			for (let t = 0; t < 10_000; t += ZOOM_TIMELINE_STEP_MS) {
				if (camera.sample(t).amount > ZOOM_DEPTH_SCALES[3] - 0.05) return t;
			}
			return Number.POSITIVE_INFINITY;
		};
		expect(reach(1522.575)).toBeGreaterThan(reach(200) * 2);
	});
});

describe("SpringMassDamper", () => {
	it("settles exactly on its target in every damping regime", () => {
		for (const friction of [10, 40, 42.4264, 120]) {
			const spring = new SpringMassDamper({ tension: 200, mass: 2.25, friction });
			spring.target = { x: 2, y: -1 };
			for (let i = 0; i < 2000 && !spring.isAtRest(); i += 1) spring.run(8);
			expect(spring.isAtRest()).toBe(true);
			expect(spring.position).toEqual({ x: 2, y: -1 });
		}
	});

	it("carries velocity across target changes", () => {
		const spring = new SpringMassDamper({ tension: 200, mass: 2.25, friction: 40 });
		spring.target = { x: 1, y: 0 };
		spring.run(8);
		spring.run(8);
		const velocity = spring.velocity.x;
		expect(velocity).toBeGreaterThan(0);
		spring.target = { x: 0, y: 0 };
		spring.run(8);
		// Still moving forward for a moment despite the reversed target.
		expect(spring.position.x).toBeGreaterThan(0);
	});
});

describe("normalizeZoomEngine", () => {
	it("keeps the timeline engine and puts everything else (old projects) on legacy", () => {
		expect(normalizeZoomEngine("timeline")).toBe("timeline");
		expect(normalizeZoomEngine("legacy")).toBe("legacy");
		expect(normalizeZoomEngine(undefined)).toBe("legacy");
		expect(normalizeZoomEngine("cap")).toBe("legacy");
	});
});
