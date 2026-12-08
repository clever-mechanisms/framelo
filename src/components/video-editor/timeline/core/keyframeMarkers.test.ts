import { describe, expect, it } from "vitest";
import { createAnnotationMask } from "@/lib/scene/frame/annotationMask";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "@/lib/scene/model/annotations";
import { rippleAnnotationRegions } from "@/lib/scene/model/clipSequence";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { buildTimelineItems } from "../model/timelineModel";
import {
	type ClipPresentation,
	getClipDisplaySpan,
	getRegionDisplaySpan,
} from "./clipPresentation";
import { getKeyframeMarkers } from "./keyframeMarkers";

// 10 ms per pixel, like a timeline zoomed to show 10 s across 1000 px.
const MS_PER_PX = 10;
const toPx = (ms: number) => ms / MS_PER_PX;

function maskAnnotation(
	keyframeTimes: number[],
	overrides: Partial<AnnotationRegion> = {},
): AnnotationRegion {
	return {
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
			...createAnnotationMask("pixelate"),
			keyframes: {
				position: keyframeTimes.map((timeMs) => ({ timeMs, x: timeMs / 100, y: 0 })),
				size: [],
				intensity: [],
			},
		},
		...overrides,
	};
}

function present(clips: ClipRegion[]): ClipPresentation[] {
	const spans = clips.map((clip) => ({ start: clip.startMs, end: clip.endMs }));
	return spans.map((span) => ({ span, displaySpan: getClipDisplaySpan(span, spans, MS_PER_PX) }));
}

/** The markers the timeline draws for the first annotation, as Item computes them. */
function markersFor(
	annotations: AnnotationRegion[],
	clips: ClipRegion[],
	range = { start: 0, end: 10_000 },
) {
	const item = buildTimelineItems({
		zoomRegions: [],
		clipRegions: clips,
		annotationRegions: annotations,
		audioRegions: [],
	}).find((entry) => entry.variant === "annotation");
	if (!item) throw new Error("no annotation item");
	const presentation = present(clips);
	const display = getRegionDisplaySpan(item.span, presentation);
	return getKeyframeMarkers(
		item.keyframeOffsetsMs ?? [],
		item.span,
		presentation,
		{ start: Math.max(display.start, range.start), end: Math.min(display.end, range.end) },
		toPx,
	);
}

describe("mask keyframe markers", () => {
	const oneClip: ClipRegion[] = [{ id: "c1", startMs: 0, endMs: 10_000, speed: 1 }];

	it("only blur annotations with mask keyframes carry them on their timeline item", () => {
		const [withKeys, noKeys, textWithStoredMask] = buildTimelineItems({
			zoomRegions: [],
			clipRegions: [],
			annotationRegions: [
				maskAnnotation([0, 1500]),
				maskAnnotation([], { id: "mask-2" }),
				maskAnnotation([500], { id: "text-1", type: "text" }),
			],
			audioRegions: [],
		});
		expect(withKeys.keyframeOffsetsMs).toEqual([0, 1500]);
		expect(noKeys).not.toHaveProperty("keyframeOffsetsMs");
		expect(textWithStoredMask).not.toHaveProperty("keyframeOffsetsMs");
	});

	it("places each keyframe at its time from the block start", () => {
		const markers = markersFor([maskAnnotation([0, 1500, 4000])], oneClip);
		expect(markers).toEqual([
			{ offsetMs: 0, offsetPx: 0 },
			{ offsetMs: 1500, offsetPx: 150 },
			{ offsetMs: 4000, offsetPx: 400 },
		]);
	});

	it("moves with the annotation and drops keyframes a shorter trim left behind", () => {
		const moved = maskAnnotation([0, 1500, 3800], { startMs: 3000, endMs: 6000 });
		expect(markersFor([moved], oneClip)).toEqual([
			{ offsetMs: 0, offsetPx: 0 },
			{ offsetMs: 1500, offsetPx: 150 },
		]);
	});

	it("measures from the visible start when the block runs off the left edge", () => {
		const markers = markersFor([maskAnnotation([0, 1500, 4000])], oneClip, {
			start: 2000,
			end: 4000,
		});
		// 0 ms (at 1 s) is scrolled out; 1.5 s (2.5 s) is 50 px in; 4 s (5 s) is past the range.
		expect(markers).toEqual([{ offsetMs: 1500, offsetPx: 50 }]);
	});

	it("follows a speed change of the clip under the mask", () => {
		const before: ClipRegion[] = [
			{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
			{ id: "b", startMs: 2000, endMs: 5000, sourceStartMs: 2000, speed: 1 },
		];
		const after: ClipRegion[] = [before[0], { ...before[1], endMs: 3500, speed: 2 }];
		const region = maskAnnotation([0, 2000, 3000], { startMs: 2000, endMs: 5000 });
		const [faster] = rippleAnnotationRegions([region], before, after);
		const presentation = present(after);
		const markers = markersFor([faster], after);
		// 2x: keyframes 0 / 1 / 1.5 s from the start, on the second clip's display span.
		expect(markers.map((marker) => marker.offsetMs)).toEqual([0, 1000, 1500]);
		const clipB = presentation[1];
		const scale =
			(clipB.displaySpan.end - clipB.displaySpan.start) / (clipB.span.end - clipB.span.start);
		expect(markers[1].offsetPx).toBeCloseTo(toPx(1000 * scale), 6);
		expect(markers[2].offsetPx).toBeCloseTo(toPx(1500 * scale), 6);
	});

	it("keeps keyframes on their footage across a cut, on either side of the seam gutter", () => {
		// Delete 2.5-3.5 s of a 6 s recording that was split into three clips.
		const before: ClipRegion[] = [
			{ id: "a", startMs: 0, endMs: 2500, speed: 1 },
			{ id: "x", startMs: 2500, endMs: 3500, sourceStartMs: 2500, speed: 1 },
			{ id: "b", startMs: 3500, endMs: 6000, sourceStartMs: 3500, speed: 1 },
		];
		const after: ClipRegion[] = [before[0], { ...before[2], startMs: 2500, endMs: 5000 }];
		const region = maskAnnotation([0, 1000, 2000, 3000, 4000], { startMs: 1000, endMs: 5000 });
		const [cut] = rippleAnnotationRegions([region], before, after);
		expect(cut).toMatchObject({ startMs: 1000, endMs: 4000 });
		// The keyframe on the deleted footage collapses onto the cut; the rest keep their frames.
		expect(cut.mask?.keyframes.position.map((key) => key.timeMs)).toEqual([
			0, 1000, 1500, 2000, 3000,
		]);

		const presentation = present(after);
		const [clipA, clipB] = presentation;
		expect(clipB.displaySpan.start - clipA.displaySpan.end).toBeGreaterThan(0);
		const blockStart = getRegionDisplaySpan({ start: 1000, end: 4000 }, presentation).start;
		const markers = markersFor([cut], after);
		const at = (offsetMs: number) =>
			markers.find((marker) => marker.offsetMs === offsetMs)?.offsetPx;
		// Before the cut, on the first clip.
		expect(at(1000)).toBeCloseTo(toPx(2000 * scaleOf(clipA) - blockStart), 6);
		// On the cut: at the second clip's start, after the gutter.
		expect(at(1500)).toBeCloseTo(toPx(clipB.displaySpan.start - blockStart), 6);
		// After the cut: on the second clip, past the gutter.
		expect(at(2000)).toBeCloseTo(
			toPx(clipB.displaySpan.start + 500 * scaleOf(clipB) - blockStart),
			6,
		);
		expect(markers).toHaveLength(5);
	});

	it("keeps a keyframe on the block's end on the block when the end is a cut", () => {
		const clips: ClipRegion[] = [
			{ id: "a", startMs: 0, endMs: 3000, speed: 1 },
			{ id: "b", startMs: 3000, endMs: 6000, sourceStartMs: 4000, speed: 1 },
		];
		const [clipA] = present(clips);
		const markers = markersFor(
			[maskAnnotation([0, 2000], { startMs: 1000, endMs: 3000 })],
			clips,
		);
		// The end keyframe sits on the first clip's (inset) end, not past the gutter.
		expect(markers[1].offsetPx).toBeCloseTo(
			toPx(clipA.displaySpan.end - 1000 * scaleOf(clipA)),
			6,
		);
	});
});

function scaleOf(clip: ClipPresentation) {
	return (clip.displaySpan.end - clip.displaySpan.start) / (clip.span.end - clip.span.start);
}
