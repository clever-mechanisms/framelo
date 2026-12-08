import { describe, expect, it } from "vitest";
import { createAnnotationMask } from "@/lib/scene/frame/annotationMask";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "@/lib/scene/model/annotations";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import {
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
	sortClipRegions,
} from "@/lib/scene/model/clips";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import {
	type ClipCutState,
	cutSourceRanges,
	mapSourceRangesToTimeline,
	mergeSourceRanges,
	type SourceRange,
} from "./clipCut";

function idFactory(prefix = "clip-new") {
	let next = 1;
	return () => `${prefix}-${next++}`;
}

function zoom(id: string, startMs: number, endMs: number) {
	return { id, startMs, endMs, depth: 2, focus: { cx: 0.5, cy: 0.5 } } as unknown as ZoomRegion;
}

function audio(id: string, startMs: number, endMs: number): AudioRegion {
	return { id, startMs, endMs, audioPath: "/a.wav", volume: 1 };
}

function state(clips: ClipRegion[], extra: Partial<ClipCutState> = {}): ClipCutState {
	return {
		clipRegions: clips,
		zoomRegions: [],
		annotationRegions: [],
		audioRegions: [],
		...extra,
	};
}

const ONE_CLIP: ClipRegion[] = [{ id: "a", startMs: 0, endMs: 10000, speed: 1 }];

describe("mergeSourceRanges", () => {
	it("sorts, merges overlapping and touching ranges and drops invalid ones", () => {
		expect(
			mergeSourceRanges([
				{ startMs: 6000, endMs: 7000 },
				{ startMs: 2900, endMs: 3500 },
				{ startMs: 2000, endMs: 3000 },
				{ startMs: 3500, endMs: 3600 },
				{ startMs: 5000, endMs: 5000 },
				{ startMs: Number.NaN, endMs: 1 },
			]),
		).toEqual([
			{ startMs: 2000, endMs: 3600 },
			{ startMs: 6000, endMs: 7000 },
		]);
	});
});

describe("mapSourceRangesToTimeline", () => {
	it("maps a source range to every clip that plays it, through speed and reordering", () => {
		const clips: ClipRegion[] = [
			{ id: "late", startMs: 0, endMs: 2500, sourceStartMs: 5000, speed: 2 },
			{ id: "early", startMs: 2500, endMs: 7500, sourceStartMs: 0, speed: 1 },
		];
		expect(mapSourceRangesToTimeline([{ startMs: 4000, endMs: 6000 }], clips)).toEqual([
			{ clipId: "late", startMs: 0, endMs: 500, sourceStartMs: 5000, sourceEndMs: 6000 },
			{ clipId: "early", startMs: 6500, endMs: 7500, sourceStartMs: 4000, sourceEndMs: 5000 },
		]);
	});

	it("returns nothing for footage that is already cut", () => {
		const clips: ClipRegion[] = [{ id: "a", startMs: 0, endMs: 5000, speed: 1 }];
		expect(mapSourceRangesToTimeline([{ startMs: 6000, endMs: 7000 }], clips)).toEqual([]);
	});
});

describe("cutSourceRanges", () => {
	it("splits the clip, drops the span and closes the gap", () => {
		const result = cutSourceRanges(state(ONE_CLIP), [{ startMs: 2000, endMs: 3000 }], {
			createId: idFactory(),
		});
		expect(result.status).toBe("cut");
		if (result.status !== "cut") return;
		expect(result.state.clipRegions).toEqual([
			{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
			{ id: "clip-new-1", startMs: 2000, endMs: 9000, sourceStartMs: 3000, speed: 1 },
		]);
		expect(result.removedMs).toBe(1000);
		expect(result.clipOrigins).toEqual({ "clip-new-1": "a" });
	});

	it("ripples zoom, annotation and audio regions with the clips", () => {
		const result = cutSourceRanges(
			state(ONE_CLIP, {
				zoomRegions: [
					zoom("after", 4000, 5000),
					zoom("spanning", 1500, 3500),
					zoom("inside", 2200, 2800),
					zoom("before", 0, 1000),
				],
				annotationRegions: [
					{ id: "blur", startMs: 2500, endMs: 6000 } as unknown as AnnotationRegion,
				],
				audioRegions: [audio("music", 5000, 6000), audio("inCut", 2500, 4000)],
			}),
			[{ startMs: 2000, endMs: 3000 }],
			{ createId: idFactory() },
		);
		if (result.status !== "cut") throw new Error(result.status);
		const spans = (regions: { id: string; startMs: number; endMs: number }[]) =>
			regions.map(({ id, startMs, endMs }) => ({ id, startMs, endMs }));
		expect(spans(result.state.zoomRegions)).toEqual([
			{ id: "after", startMs: 3000, endMs: 4000 },
			{ id: "spanning", startMs: 1500, endMs: 2500 },
			{ id: "before", startMs: 0, endMs: 1000 },
		]);
		expect(spans(result.state.annotationRegions)).toEqual([
			{ id: "blur", startMs: 2000, endMs: 5000 },
		]);
		// Imported audio keeps its length; an anchor inside the cut moves to the cut point.
		expect(spans(result.state.audioRegions)).toEqual([
			{ id: "music", startMs: 4000, endMs: 5000 },
			{ id: "inCut", startMs: 2000, endMs: 3500 },
		]);
	});

	it("keeps the clip id when the cut touches the clip's start or end", () => {
		const head = cutSourceRanges(state(ONE_CLIP), [{ startMs: 0, endMs: 500 }], {
			createId: idFactory(),
		});
		if (head.status !== "cut") throw new Error(head.status);
		expect(head.state.clipRegions).toEqual([
			{ id: "a", startMs: 0, endMs: 9500, sourceStartMs: 500, speed: 1 },
		]);
		expect(head.clipOrigins).toEqual({});

		const tail = cutSourceRanges(state(ONE_CLIP), [{ startMs: 9500, endMs: 10000 }], {
			createId: idFactory(),
		});
		if (tail.status !== "cut") throw new Error(tail.status);
		expect(tail.state.clipRegions).toEqual([{ id: "a", startMs: 0, endMs: 9500, speed: 1 }]);
	});

	it("cuts several ranges in one edit, merging overlaps first", () => {
		const result = cutSourceRanges(
			state(ONE_CLIP),
			[
				{ startMs: 6000, endMs: 7000 },
				{ startMs: 2000, endMs: 3000 },
				{ startMs: 2900, endMs: 3500 },
			],
			{ createId: idFactory() },
		);
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.state.clipRegions).toEqual([
			{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
			{ id: "clip-new-2", startMs: 2000, endMs: 4500, sourceStartMs: 3500, speed: 1 },
			{ id: "clip-new-1", startMs: 4500, endMs: 7500, sourceStartMs: 7000, speed: 1 },
		]);
		expect(result.removedMs).toBe(2500);
		expect(result.cutRanges.map((range) => [range.startMs, range.endMs])).toEqual([
			[2000, 3500],
			[6000, 7000],
		]);
	});

	it("cuts sped-up clips in source time", () => {
		const result = cutSourceRanges(
			state([{ id: "fast", startMs: 0, endMs: 5000, speed: 2 }]),
			[{ startMs: 2000, endMs: 4000 }],
			{ createId: idFactory() },
		);
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.state.clipRegions).toEqual([
			{ id: "fast", startMs: 0, endMs: 1000, speed: 2 },
			{ id: "clip-new-1", startMs: 1000, endMs: 4000, sourceStartMs: 4000, speed: 2 },
		]);
		expect(result.removedMs).toBe(1000);
	});

	it("cuts every clip that plays the range, including reordered ones", () => {
		const clips: ClipRegion[] = [
			{ id: "A", startMs: 0, endMs: 5000, sourceStartMs: 5000, speed: 1 },
			{ id: "B", startMs: 5000, endMs: 10000, sourceStartMs: 0, speed: 1 },
		];
		const result = cutSourceRanges(state(clips), [{ startMs: 4000, endMs: 6000 }], {
			createId: idFactory(),
		});
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.state.clipRegions).toEqual([
			{ id: "A", startMs: 0, endMs: 4000, sourceStartMs: 6000, speed: 1 },
			{ id: "B", startMs: 4000, endMs: 8000, sourceStartMs: 0, speed: 1 },
		]);
		expect(result.removedMs).toBe(2000);
	});

	it("refuses a cut that would remove all footage", () => {
		const input = state(ONE_CLIP);
		expect(
			cutSourceRanges(input, [{ startMs: 0, endMs: 10000 }], { createId: idFactory() }),
		).toEqual({ status: "empty-timeline" });
		expect(input.clipRegions).toEqual(ONE_CLIP);
	});

	it("leaves the edit alone for cut footage and sub-millisecond spans", () => {
		const trimmed = state([{ id: "a", startMs: 0, endMs: 5000, speed: 1 }]);
		expect(
			cutSourceRanges(trimmed, [{ startMs: 6000, endMs: 7000 }], { createId: idFactory() }),
		).toEqual({ status: "unchanged" });
		expect(
			cutSourceRanges(trimmed, [{ startMs: 1000, endMs: 1000.5 }], { createId: idFactory() }),
		).toEqual({ status: "unchanged" });
	});

	it("is deterministic and does not mutate its input", () => {
		const input = state(
			[
				{ id: "a", startMs: 0, endMs: 4000, speed: 1.5 },
				{ id: "b", startMs: 4000, endMs: 9000, sourceStartMs: 6000, speed: 1, muted: true },
			],
			{ zoomRegions: [zoom("z", 1000, 8000)], audioRegions: [audio("m", 7000, 9000)] },
		);
		const snapshot = structuredClone(input);
		const ranges = [
			{ startMs: 1200, endMs: 1800 },
			{ startMs: 7000, endMs: 7400 },
		];
		const first = cutSourceRanges(input, ranges, { createId: idFactory() });
		const second = cutSourceRanges(input, ranges, { createId: idFactory() });
		expect(first).toEqual(second);
		expect(input).toEqual(snapshot);
		if (first.status !== "cut") throw new Error(first.status);
		// Clip-level settings travel with both halves of a split.
		expect(first.state.clipRegions.filter((clip) => clip.muted)).toHaveLength(2);
		// The sequence stays contiguous.
		const clips = first.state.clipRegions;
		for (let index = 1; index < clips.length; index += 1) {
			expect(clips[index].startMs).toBe(clips[index - 1].endMs);
		}
	});
});

function rng(seed: number) {
	let s = seed >>> 0;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}
const SPEEDS = [0.5, 0.75, 1, 1, 1, 1.25, 1.5, 2];

function coverage(clips: ClipRegion[], at: number) {
	return clips.filter((c) => at >= getClipSourceStartMs(c) && at < getClipSourceEndMs(c)).length;
}

describe("cutSourceRanges invariants", () => {
	it("removes exactly the ranges and keeps every other source frame (random sequences)", () => {
		let cuts = 0;
		for (let seed = 1; seed < 200; seed++) {
			const r = rng(seed);
			const n = 1 + Math.floor(r() * 4);
			const clips: ClipRegion[] = [];
			let cursor = 0;
			for (let i = 0; i < n; i++) {
				const speed = SPEEDS[Math.floor(r() * SPEEDS.length)];
				const src = Math.round(r() * 8000);
				const dur = 500 + Math.round(r() * 3000);
				clips.push({
					id: `c${i}`,
					startMs: cursor,
					endMs: cursor + dur,
					sourceStartMs: src,
					speed,
				});
				cursor += dur;
			}
			const ranges: SourceRange[] = Array.from({ length: 1 + Math.floor(r() * 4) }, () => {
				const s = Math.round(r() * 11000);
				return { startMs: s, endMs: s + 20 + Math.round(r() * 1500) };
			});
			let id = 0;
			const result = cutSourceRanges(
				{ clipRegions: clips, zoomRegions: [], annotationRegions: [], audioRegions: [] },
				ranges,
				{ createId: () => `n${id++}` },
			);
			if (result.status !== "cut") continue;
			cuts++;
			const after = sortClipRegions(result.state.clipRegions);
			// packed
			let pos = 0;
			for (const c of after) {
				expect(c.startMs, `seed ${seed}`).toBe(pos);
				expect(c.endMs).toBeGreaterThan(c.startMs);
				pos = c.endMs;
			}
			// no cut source plays (2 ms tolerance at the edges)
			for (const range of ranges) {
				for (let t = range.startMs + 2; t < range.endMs - 2; t += 7) {
					expect(coverage(after, t), `seed ${seed} t ${t}`).toBe(0);
				}
			}
			// all other source keeps its coverage count
			for (let t = 0; t < 14000; t += 13) {
				const nearCut = ranges.some((rg) => t > rg.startMs - 3 && t < rg.endMs + 3);
				const nearEdge = clips.some(
					(c) =>
						Math.abs(t - getClipSourceStartMs(c)) < 3 ||
						Math.abs(t - getClipSourceEndMs(c)) < 3,
				);
				if (nearCut || nearEdge) continue;
				expect(coverage(after, t), `seed ${seed} t ${t}`).toBe(coverage(clips, t));
			}
			// removed time matches
			const before = Math.max(...clips.map((c) => c.endMs));
			expect(result.removedMs).toBe(before - pos);
		}
		expect(cuts).toBeGreaterThan(100);
	});
});

describe("cutSourceRanges with keyframed masks", () => {
	it("moves mask keyframes with the footage they were set on", () => {
		const mask = createAnnotationMask("pixelate");
		const region: AnnotationRegion = {
			id: "mask-1",
			startMs: 1000,
			endMs: 5000,
			type: "blur",
			content: "",
			position: { x: 10, y: 20 },
			size: { width: 30, height: 40 },
			style: { ...DEFAULT_ANNOTATION_STYLE },
			zIndex: 1,
			blurIntensity: 20,
			mask: {
				...mask,
				keyframes: {
					// Timeline 1000, 3000 and 5000 ms (relative to the annotation start).
					position: [
						{ timeMs: 0, x: 0, y: 0 },
						{ timeMs: 2000, x: 20, y: 20 },
						{ timeMs: 4000, x: 40, y: 40 },
					],
					size: [],
					intensity: [{ timeMs: 3000, value: 0.8 }],
				},
			},
		};
		const result = cutSourceRanges(
			state(ONE_CLIP, { annotationRegions: [region] }),
			[{ startMs: 1500, endMs: 2500 }],
			{ createId: idFactory() },
		);
		if (result.status !== "cut") throw new Error(result.status);
		const [moved] = result.state.annotationRegions;
		expect(moved).toMatchObject({ startMs: 1000, endMs: 4000 });
		// Plain rippleRegions would leave these at 2000/4000/3000 and so off the footage.
		expect(moved.mask?.keyframes.position).toEqual([
			{ timeMs: 0, x: 0, y: 0 },
			{ timeMs: 1000, x: 20, y: 20 },
			{ timeMs: 3000, x: 40, y: 40 },
		]);
		expect(moved.mask?.keyframes.intensity).toEqual([{ timeMs: 2000, value: 0.8 }]);
	});
});
