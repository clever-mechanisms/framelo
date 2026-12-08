import { describe, expect, it } from "vitest";

import {
	type BlockedClipSpeedChange,
	formatClipSpeedLabel,
	mergeClipSpeedRegions,
	planClipSpeedChange,
} from "./clipSpeedChange";

describe("formatClipSpeedLabel", () => {
	it("returns labels only for non-default positive speeds", () => {
		expect(formatClipSpeedLabel(1)).toBeNull();
		expect(formatClipSpeedLabel(0)).toBeNull();
		expect(formatClipSpeedLabel(-1)).toBeNull();
		expect(formatClipSpeedLabel(Number.POSITIVE_INFINITY)).toBeNull();
		expect(formatClipSpeedLabel(Number.NaN)).toBeNull();
		expect(formatClipSpeedLabel(0.5)).toBe("0.5x");
		expect(formatClipSpeedLabel(2)).toBe("2x");
	});
});

describe("mergeClipSpeedRegions", () => {
	it("returns the speed regions unchanged when every clip plays at 1x", () => {
		const speedRegions = [{ id: "speed-1", startMs: 0, endMs: 1_000, speed: 2 as const }];
		expect(
			mergeClipSpeedRegions(speedRegions, [
				{ id: "clip-1", startMs: 0, endMs: 5_000, speed: 1 },
			]),
		).toBe(speedRegions);
	});

	it("adds a source-time region for each sped-up clip that no speed region covers", () => {
		const speedRegions = [{ id: "speed-1", startMs: 0, endMs: 1_000, speed: 2 as const }];
		const clipRegions = [
			// Overlaps speed-1 in source time, so the explicit speed region wins.
			{ id: "clip-a", startMs: 0, endMs: 2_000, speed: 0.5 },
			// Timeline 2-4 s reads source 8-12 s at 2x.
			{ id: "clip-b", startMs: 2_000, endMs: 4_000, sourceStartMs: 8_000, speed: 2 },
			{ id: "clip-c", startMs: 4_000, endMs: 6_000, sourceStartMs: 12_000, speed: 1 },
		];

		expect(mergeClipSpeedRegions(speedRegions, clipRegions)).toEqual([
			speedRegions[0],
			{ id: "clip-speed-clip-b", startMs: 8_000, endMs: 12_000, speed: 2 },
		]);
	});

	it("keeps clip speed when a speed region only touches the clip's edge", () => {
		expect(
			mergeClipSpeedRegions(
				[{ id: "speed-1", startMs: 0, endMs: 1_000, speed: 2 }],
				[{ id: "clip-a", startMs: 1_000, endMs: 2_000, speed: 1.5 }],
			),
		).toEqual([
			{ id: "speed-1", startMs: 0, endMs: 1_000, speed: 2 },
			{ id: "clip-speed-clip-a", startMs: 1_000, endMs: 2_500, speed: 1.5 },
		]);
	});
});

describe("planClipSpeedChange", () => {
	it("returns null for missing clips and invalid speeds", () => {
		const clipRegions = [{ id: "clip-1", startMs: 0, endMs: 5_000, speed: 1 }];

		expect(
			planClipSpeedChange({
				clipRegions,
				zoomRegions: [],
				selectedClipId: "missing",
				speed: 0.5,
			}),
		).toBeNull();

		for (const speed of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(
				planClipSpeedChange({
					clipRegions,
					zoomRegions: [],
					selectedClipId: "clip-1",
					speed,
				}),
			).toBeNull();
		}
	});

	it("extends an isolated clip when slowing it down", () => {
		const result = planClipSpeedChange({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 5_000, speed: 1 }],
			zoomRegions: [],
			selectedClipId: "clip-1",
			speed: 0.5,
		});

		expect(result).toEqual({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 10_000, speed: 0.5 }],
			zoomRegions: [],
		});
	});

	it("shortens an isolated clip when speeding it up", () => {
		const result = planClipSpeedChange({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 6_000, speed: 1 }],
			zoomRegions: [],
			selectedClipId: "clip-1",
			speed: 2,
		});

		expect(result).toEqual({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 3_000, speed: 2 }],
			zoomRegions: [],
		});
	});

	it("treats invalid stored clip speed as 1x", () => {
		const result = planClipSpeedChange({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 4_000, speed: Number.NaN }],
			zoomRegions: [],
			selectedClipId: "clip-1",
			speed: 0.5,
		});

		expect(result).toEqual({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 8_000, speed: 0.5 }],
			zoomRegions: [],
		});
	});

	it("blocks slow speed changes that would overlap the next clip", () => {
		const result = planClipSpeedChange({
			clipRegions: [
				{ id: "clip-1", startMs: 0, endMs: 5_000, speed: 1 },
				{ id: "clip-2", startMs: 5_000, endMs: 10_000, speed: 1 },
			],
			zoomRegions: [],
			selectedClipId: "clip-1",
			speed: 0.5,
		}) as BlockedClipSpeedChange;

		expect(result.blockedReason).toBe("clip-overlap");
	});

	it("scales zoom regions inside the changed clip", () => {
		const result = planClipSpeedChange({
			clipRegions: [{ id: "clip-1", startMs: 1_000, endMs: 5_000, speed: 1 }],
			zoomRegions: [
				{
					id: "zoom-1",
					startMs: 2_000,
					endMs: 3_000,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
			],
			selectedClipId: "clip-1",
			speed: 0.5,
		});

		expect(result).toEqual({
			clipRegions: [{ id: "clip-1", startMs: 1_000, endMs: 9_000, speed: 0.5 }],
			zoomRegions: [
				{
					id: "zoom-1",
					startMs: 3_000,
					endMs: 5_000,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
			],
		});
	});

	it("does not scale zoom regions that start outside the changed clip", () => {
		const result = planClipSpeedChange({
			clipRegions: [{ id: "clip-1", startMs: 2_000, endMs: 6_000, speed: 1 }],
			zoomRegions: [
				{
					id: "zoom-before",
					startMs: 1_000,
					endMs: 1_500,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
				{
					id: "zoom-after",
					startMs: 6_000,
					endMs: 6_500,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
			],
			selectedClipId: "clip-1",
			speed: 0.5,
		});

		expect(result).toEqual({
			clipRegions: [{ id: "clip-1", startMs: 2_000, endMs: 10_000, speed: 0.5 }],
			zoomRegions: [
				{
					id: "zoom-before",
					startMs: 1_000,
					endMs: 1_500,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
				{
					id: "zoom-after",
					startMs: 6_000,
					endMs: 6_500,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
			],
		});
	});

	it("blocks speed changes that would make scaled zooms overlap unchanged zooms", () => {
		const result = planClipSpeedChange({
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 5_000, speed: 1 }],
			zoomRegions: [
				{
					id: "zoom-1",
					startMs: 2_000,
					endMs: 3_000,
					depth: 2,
					focus: { cx: 0.5, cy: 0.5 },
				},
				{
					id: "zoom-2",
					startMs: 5_500,
					endMs: 6_500,
					depth: 3,
					focus: { cx: 0.5, cy: 0.5 },
				},
			],
			selectedClipId: "clip-1",
			speed: 0.5,
		}) as BlockedClipSpeedChange;

		expect(result.blockedReason).toBe("zoom-overlap");
	});
});
