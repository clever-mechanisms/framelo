import { describe, expect, it } from "vitest";
import { normalizeLoadedProjectEditor } from "@/lib/project/projectPersistence";
import { EMPTY_EDIT_TIMELINE_STATE } from "@/lib/scene/editTimeline";
import { editTimelineReducer } from "@/lib/scene/editTimelineReducer";
import { mergeClipSpeedRegions } from "../clips/clipSpeedChange";
import { getExportOutputDurationMs } from "../export/exportEstimate";
import {
	captionSpanToSource,
	projectCaptionCues,
	resolveSelectedCaptionFragmentId,
	retimeCaptionFragment,
} from "./captionTimeline";

const clips = [
	{ id: "a", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 3 },
	{ id: "b", startMs: 2000, endMs: 3000, sourceStartMs: 6000, speed: 3 },
];
describe("caption timeline projection", () => {
	it("omits deleted captions and splits crossing cues around gaps with distinct identities", () => {
		const fragments = projectCaptionCues(
			[
				{ id: "deleted", startMs: 3100, endMs: 5900, text: "gone" },
				{ id: "crossing", startMs: 1500, endMs: 7500, text: "kept" },
			],
			clips,
		);
		expect(
			fragments.map(({ sourceCueId, startMs, endMs }) => ({ sourceCueId, startMs, endMs })),
		).toEqual([
			{ sourceCueId: "crossing", startMs: 500, endMs: 1000 },
			{ sourceCueId: "crossing", startMs: 2000, endMs: 2500 },
		]);
		expect(new Set(fragments.map(({ id }) => id)).size).toBe(2);
	});
	it("projects reused footage at every timeline position", () => {
		const cue = { id: "cue", startMs: 0, endMs: 1500, text: "hello" };
		const fragments = projectCaptionCues([cue], [clips[0], { ...clips[1], sourceStartMs: 0 }]);
		expect(fragments.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
			[0, 500],
			[2000, 2500],
		]);
		expect(projectCaptionCues([cue], [])).toEqual([]);
	});
	it("retimes within the selected clip even at its cut boundary", () => {
		expect(captionSpanToSource(clips[0], { start: 500, end: 1000 })).toEqual({
			startMs: 1500,
			endMs: 3000,
		});
		expect(captionSpanToSource(clips[1], { start: 2000, end: 4000 })).toEqual({
			startMs: 6000,
			endMs: 9000,
		});
	});
	it("preserves the other fragment when resizing one edge of a crossing cue", () => {
		const fragments = projectCaptionCues(
			[{ id: "cue", startMs: 1500, endMs: 7500, text: "hello" }],
			clips,
		);
		expect(retimeCaptionFragment(fragments[0], { start: 600, end: 1000 })).toEqual({
			startMs: 1800,
			endMs: 7500,
		});
		expect(retimeCaptionFragment(fragments[1], { start: 2000, end: 2600 })).toEqual({
			startMs: 1500,
			endMs: 7800,
		});
	});
	it("projects and clips cue.words into timeline time while keeping sourceCue.words untouched", () => {
		const originalWords = [
			{ text: "before", startMs: 1500, endMs: 2400 },
			{ text: "cut", startMs: 3600, endMs: 5400 },
			{ text: "after", startMs: 6300, endMs: 7200 },
		];
		const fragments = projectCaptionCues(
			[
				{
					id: "cue",
					startMs: 1500,
					endMs: 7500,
					text: "before cut after",
					words: originalWords,
				},
			],
			clips,
		);
		expect(fragments[0].words).toEqual([{ text: "before", startMs: 500, endMs: 800 }]);
		expect(fragments[1].words).toEqual([{ text: "after", startMs: 2100, endMs: 2400 }]);
		expect(fragments[0].sourceCue.words).toEqual(originalWords);
	});
});

describe("selected caption fragment", () => {
	const fragments = projectCaptionCues(
		[
			{ id: "other", startMs: 0, endMs: 400, text: "first" },
			{ id: "crossing", startMs: 1500, endMs: 7500, text: "kept" },
		],
		clips,
	);
	const [, firstCrossing, secondCrossing] = fragments;

	it("highlights the fragment under the playhead, else the first one", () => {
		expect(resolveSelectedCaptionFragmentId(fragments, "crossing", 2200)).toBe(
			secondCrossing.id,
		);
		expect(resolveSelectedCaptionFragmentId(fragments, "crossing", 600)).toBe(firstCrossing.id);
		expect(resolveSelectedCaptionFragmentId(fragments, "crossing", 1500)).toBe(
			firstCrossing.id,
		);
		// End is exclusive.
		expect(resolveSelectedCaptionFragmentId(fragments, "crossing", 2500)).toBe(
			firstCrossing.id,
		);
	});

	it("highlights nothing without a selection or a matching cue", () => {
		expect(resolveSelectedCaptionFragmentId(fragments, null, 2200)).toBeNull();
		expect(resolveSelectedCaptionFragmentId(fragments, "missing", 2200)).toBeNull();
	});
});

describe("caption alignment with legacy speedRegions", () => {
	it("projects captions without drift after loading a project with legacy speedRegions", () => {
		const loaded = normalizeLoadedProjectEditor({
			version: 2,
			videoPath: "/demo.mp4",
			editor: {
				clipRegions: [
					{ id: "clip-1", startMs: 0, endMs: 10_000, sourceStartMs: 0, speed: 1 },
				],
				speedRegions: [{ id: "speed-1", startMs: 4_000, endMs: 6_000, speed: 2 }],
				autoCaptions: [
					{ id: "cue-before", startMs: 1_000, endMs: 2_000, text: "Before speed" },
					{ id: "cue-fast", startMs: 4_000, endMs: 6_000, text: "During speed" },
					{ id: "cue-after", startMs: 7_000, endMs: 8_000, text: "After speed" },
				],
			},
		});

		expect(loaded.speedRegions).toEqual([]);
		expect(mergeClipSpeedRegions(loaded.speedRegions, loaded.clipRegions)).toEqual([
			{ id: "clip-speed-clip-1-speed-1", startMs: 4_000, endMs: 6_000, speed: 2 },
		]);
		expect(getExportOutputDurationMs(loaded.clipRegions, loaded.speedRegions)).toBe(9_000);
		expect(
			projectCaptionCues(loaded.autoCaptions, loaded.clipRegions).map(
				({ text, startMs, endMs }) => ({ text, startMs, endMs }),
			),
		).toEqual([
			{ text: "Before speed", startMs: 1_000, endMs: 2_000 },
			{ text: "During speed", startMs: 4_000, endMs: 5_000 },
			{ text: "After speed", startMs: 6_000, endMs: 7_000 },
		]);
	});

	it("keeps captions aligned for pre-clip legacy speedRegions once clips initialize from source", () => {
		const loaded = normalizeLoadedProjectEditor({
			version: 1,
			videoPath: "/legacy.mp4",
			editor: {
				speedRegions: [{ id: "speed-1", startMs: 2_000, endMs: 6_000, speed: 2 }],
				autoCaptions: [{ id: "cue-1", startMs: 7_000, endMs: 8_000, text: "After speed" }],
			},
		});
		const started = editTimelineReducer(EMPTY_EDIT_TIMELINE_STATE, {
			type: "startEdit",
			snapshot: loaded,
			clipsSetUp: false,
		});
		const initialized = editTimelineReducer(started, {
			type: "initFromSource",
			durationMs: 10_000,
		});

		expect(
			getExportOutputDurationMs(initialized.edit.clipRegions, initialized.edit.speedRegions),
		).toBe(8_000);
		expect(
			projectCaptionCues(initialized.edit.autoCaptions, initialized.edit.clipRegions),
		).toEqual([expect.objectContaining({ text: "After speed", startMs: 5_000, endMs: 6_000 })]);
	});
});
