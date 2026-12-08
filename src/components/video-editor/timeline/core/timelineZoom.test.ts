import { describe, expect, it } from "vitest";
import {
	getRangeForTimelineZoomLevel,
	getTimelineZoomLevel,
	TIMELINE_ZOOM_MAX,
} from "./timelineZoom";

const bounds = { totalMs: 60_000, minVisibleRangeMs: 300 };

describe("timelineZoom", () => {
	it("maps the whole video to 0 and the closest view to the maximum", () => {
		expect(getTimelineZoomLevel({ start: 0, end: 60_000 }, bounds)).toBe(0);
		expect(getTimelineZoomLevel({ start: 1_000, end: 1_300 }, bounds)).toBe(TIMELINE_ZOOM_MAX);
		const half = getTimelineZoomLevel({ start: 0, end: 30_000 }, bounds);
		expect(half).toBeGreaterThan(0);
		expect(half).toBeLessThan(TIMELINE_ZOOM_MAX / 2);
	});

	it("round-trips levels through ranges", () => {
		for (const level of [0, 12.5, 40, 75, 100]) {
			const range = getRangeForTimelineZoomLevel(level, { start: 0, end: 60_000 }, bounds);
			expect(getTimelineZoomLevel(range, bounds)).toBeCloseTo(level, 1);
		}
	});

	it("keeps the playhead at the same place on screen", () => {
		const range = { start: 10_000, end: 30_000 };
		const next = getRangeForTimelineZoomLevel(60, range, { ...bounds, anchorMs: 15_000 });
		const ratioBefore = (15_000 - range.start) / (range.end - range.start);
		const ratioAfter = (15_000 - next.start) / (next.end - next.start);
		expect(ratioAfter).toBeCloseTo(ratioBefore, 6);
	});

	it("zooms around the view center when the playhead is off screen", () => {
		const range = { start: 10_000, end: 30_000 };
		const next = getRangeForTimelineZoomLevel(60, range, { ...bounds, anchorMs: 50_000 });
		expect((next.start + next.end) / 2).toBeCloseTo(20_000, 6);
	});

	it("never leaves the video", () => {
		const next = getRangeForTimelineZoomLevel(
			20,
			{ start: 50_000, end: 60_000 },
			{ ...bounds, anchorMs: 59_900 },
		);
		expect(next.start).toBeGreaterThanOrEqual(0);
		expect(next.end).toBeLessThanOrEqual(60_000 + 1e-6);
		const zoomedOut = getRangeForTimelineZoomLevel(0, { start: 50_000, end: 51_000 }, bounds);
		expect(zoomedOut).toEqual({ start: 0, end: 60_000 });
	});

	it("handles videos shorter than the closest view", () => {
		const short = { totalMs: 200, minVisibleRangeMs: 300 };
		expect(getTimelineZoomLevel({ start: 0, end: 200 }, short)).toBe(0);
		expect(getRangeForTimelineZoomLevel(80, { start: 0, end: 200 }, short)).toEqual({
			start: 0,
			end: 200,
		});
	});
});
