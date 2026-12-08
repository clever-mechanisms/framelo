import { expect, it } from "vitest";
import {
	findClipBoundsForTime,
	isTimelineMappedTelemetry,
	mapCursorTelemetryToTimeline,
	mapKeystrokesToTimeline,
	mapTelemetryExtrasToTimeline,
} from "./clipTelemetryMapping";

const clips = [
	{ startMs: 1500, endMs: 2000, sourceStartMs: 500, speed: 1 },
	{ startMs: 0, endMs: 1000, sourceStartMs: 200, speed: 2 },
];
const samples = [-1, 200, 500, 1000, 2199, 2200, 4000].map((timeMs) => ({
	timeMs,
	cx: 0.5,
	cy: 0.3,
}));
it("projects repeated source footage, including only the last clip's end", () => {
	const mapped = mapCursorTelemetryToTimeline(samples, clips);
	expect(mapped.map((p) => p.timeMs)).toEqual([0, 150, 400, 1000, 1500, 2000]);
	expect(mapCursorTelemetryToTimeline(mapped, clips)).toBe(mapped);
	expect(isTimelineMappedTelemetry(samples)).toBe(false);
	expect(isTimelineMappedTelemetry(mapped)).toBe(true);
	expect(findClipBoundsForTime(1200, clips)).toBeUndefined();
	expect(findClipBoundsForTime(2000, clips)).toBe(clips[0]);
});
it("drops cut events, maps keys and all optional collections, and handles invalid speeds", () => {
	const clips = [{ startMs: 0, endMs: 300, sourceStartMs: 500, speed: NaN }];
	const times = [300, 500, 650, 800, 801];
	const keys = times.map((timeMs) => ({
		timeMs,
		key: "a",
		code: "KeyA",
		type: "down" as const,
		modifiers: [],
	}));
	expect(mapKeystrokesToTimeline(keys, clips).map((k) => k.timeMs)).toEqual([0, 150, 300]);
	const extras = mapTelemetryExtrasToTimeline(
		{
			appSwitches: times.map((timeMs) => ({ timeMs, appName: "text" })),
			scrollEvents: times.map((timeMs) => ({ timeMs, deltaX: 3, deltaY: 5 })),
			dirtyRects: times.map((timeMs) => ({ timeMs, rects: [], totalCoverage: 0 })),
		},
		clips,
	);
	for (const list of Object.values(extras))
		expect(list?.map((e) => e.timeMs)).toEqual([0, 150, 300]);
	expect(mapCursorTelemetryToTimeline(samples, [], 500).map((p) => p.timeMs)).toEqual([200, 500]);
	expect(mapCursorTelemetryToTimeline(samples, [{ startMs: 200, endMs: 200 }])).toEqual([]);
});
