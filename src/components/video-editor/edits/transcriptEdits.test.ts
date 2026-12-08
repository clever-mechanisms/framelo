import { describe, expect, it } from "vitest";
import { requiresClipTimelineRendering } from "@/lib/exporter/clipTimeline";
import { buildClipDecodeRuns } from "@/lib/exporter/videoTimelineSegments";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { projectCaptionCues } from "../captions/captionTimeline";
import {
	deleteTranscriptWords,
	findActiveWordIndex,
	flattenTranscriptWords,
	hasTimedTranscript,
	selectWordRange,
	stepWordSelection,
	type TranscriptEditState,
	transcriptKeyAction,
} from "./transcriptEdits";

function idFactory() {
	let next = 1;
	return () => `clip-new-${next++}`;
}

const CUES: CaptionCue[] = [
	{
		id: "c2",
		startMs: 3000,
		endMs: 4500,
		text: "second line",
		words: [
			{ text: "second", startMs: 3000, endMs: 3600 },
			{ text: "line", startMs: 3700, endMs: 4500, leadingSpace: true },
		],
	},
	{
		id: "c1",
		startMs: 0,
		endMs: 2600,
		text: "Hello um world",
		words: [
			{ text: "Hello", startMs: 0, endMs: 800 },
			{ text: "um", startMs: 1000, endMs: 1400, leadingSpace: true },
			{ text: "world", startMs: 1600, endMs: 2600, leadingSpace: true },
		],
	},
	{ id: "manual", startMs: 5000, endMs: 6000, text: "typed by hand" },
];

const CLIPS: ClipRegion[] = [{ id: "clip-1", startMs: 0, endMs: 10000, speed: 1 }];

function project(overrides: Partial<TranscriptEditState> = {}): TranscriptEditState {
	return {
		clipRegions: CLIPS,
		zoomRegions: [],
		annotationRegions: [],
		audioRegions: [],
		autoCaptions: CUES,
		...overrides,
	};
}

describe("flattenTranscriptWords", () => {
	it("lists timed words in playback order and skips cues without word timing", () => {
		const words = flattenTranscriptWords(CUES);
		expect(words.map((word) => word.text)).toEqual(["Hello", "um", "world", "second", "line"]);
		expect(words[1]).toEqual({
			text: "um",
			startMs: 1000,
			endMs: 1400,
			cueId: "c1",
			wordIndex: 1,
		});
	});

	it("hides the transcript when no cue has fully timed words", () => {
		expect(hasTimedTranscript(CUES)).toBe(true);
		expect(hasTimedTranscript([CUES[2]])).toBe(false);
		const untimed: CaptionCue = {
			id: "x",
			startMs: 0,
			endMs: 1000,
			text: "a b",
			words: [
				{ text: "a", startMs: 0, endMs: 400 },
				{ text: "b", startMs: Number.NaN, endMs: 900 },
			],
		};
		expect(hasTimedTranscript([untimed])).toBe(false);
		expect(flattenTranscriptWords([untimed])).toEqual([]);
	});
});

describe("findActiveWordIndex", () => {
	const words = flattenTranscriptWords(CUES);
	it("finds the word under the playhead and nothing between words", () => {
		expect(findActiveWordIndex(words, 0)).toBe(0);
		expect(findActiveWordIndex(words, 1200)).toBe(1);
		expect(findActiveWordIndex(words, 900)).toBe(-1);
		expect(findActiveWordIndex(words, 4499)).toBe(4);
		expect(findActiveWordIndex(words, 4500)).toBe(-1);
		expect(findActiveWordIndex([], 100)).toBe(-1);
	});
});

describe("deleteTranscriptWords", () => {
	const words = flattenTranscriptWords(CUES);
	const um = words[1];

	it("removes words from the captions only, leaving the clips alone", () => {
		const result = deleteTranscriptWords(project(), [um], "captions", {
			createId: idFactory(),
		});
		if (result.status !== "deleted") throw new Error(result.status);
		expect(result.state.clipRegions).toBe(CLIPS);
		expect(result.removedMs).toBe(0);
		const cue = result.state.autoCaptions.find((value) => value.id === "c1");
		expect(cue?.text).toBe("Hello world");
		expect(cue?.words?.map((word) => word.text)).toEqual(["Hello", "world"]);
	});

	it("drops a cue that loses every word and tightens a cue that loses its edge words", () => {
		const result = deleteTranscriptWords(
			project(),
			[words[0], words[3], words[4]],
			"captions",
			{ createId: idFactory() },
		);
		if (result.status !== "deleted") throw new Error(result.status);
		expect(result.removedCueIds).toEqual(["c2"]);
		const cue = result.state.autoCaptions.find((value) => value.id === "c1");
		expect(cue).toMatchObject({ startMs: 1000, endMs: 2600, text: "um world" });
		expect(cue?.words?.[0].leadingSpace).toBeUndefined();
	});

	it("cuts the word's source span from the video and the captions follow", () => {
		const result = deleteTranscriptWords(project(), [um], "video", {
			createId: idFactory(),
		});
		if (result.status !== "deleted") throw new Error(result.status);
		expect(result.removedMs).toBe(400);
		expect(result.state.clipRegions).toEqual([
			{ id: "clip-1", startMs: 0, endMs: 1000, speed: 1 },
			{ id: "clip-new-1", startMs: 1000, endMs: 9600, sourceStartMs: 1400, speed: 1 },
		]);
		expect(result.clipOrigins).toEqual({ "clip-new-1": "clip-1" });
		// Captions stay in source time; projected onto the new timeline, "world" moves up
		// by the cut and nothing plays inside the removed span.
		const projected = projectCaptionCues(result.state.autoCaptions, result.state.clipRegions);
		const c1Fragments = projected.filter((fragment) => fragment.sourceCueId === "c1");
		expect(c1Fragments.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
			[0, 1000],
			[1000, 2200],
		]);
		expect(c1Fragments[0].text).toBe("Hello world");
		const second = projected.find((fragment) => fragment.sourceCueId === "c2");
		expect(second).toMatchObject({ startMs: 2600, endMs: 4100 });
	});

	it("feeds both exporters a decode plan that skips the cut span", () => {
		const result = deleteTranscriptWords(project(), [um], "video", {
			createId: idFactory(),
		});
		if (result.status !== "deleted") throw new Error(result.status);
		// The exporter reads this decode plan (streamingDecoder).
		expect(requiresClipTimelineRendering(result.state.clipRegions)).toBe(true);
		expect(buildClipDecodeRuns(result.state.clipRegions)).toEqual([
			[
				{ startSec: 0, endSec: 1, speed: 1, outputStartSec: 0, outputEndSec: 1 },
				{ startSec: 1.4, endSec: 10, speed: 1, outputStartSec: 1, outputEndSec: 9.6 },
			],
		]);
	});

	it("cuts several words as one edit and merges adjacent spans", () => {
		const result = deleteTranscriptWords(project(), [words[2], words[3]], "video", {
			createId: idFactory(),
		});
		if (result.status !== "deleted") throw new Error(result.status);
		// "world" 1600-2600 and "second" 3000-3600 are separate spans.
		expect(result.removedMs).toBe(1600);
		expect(result.state.clipRegions).toHaveLength(3);
	});

	it("maps words through trims, speed and reordering", () => {
		const clips: ClipRegion[] = [
			{ id: "tail", startMs: 0, endMs: 1000, sourceStartMs: 3000, speed: 1.5 },
			{ id: "head", startMs: 1000, endMs: 3000, sourceStartMs: 0, speed: 1 },
		];
		const result = deleteTranscriptWords(project({ clipRegions: clips }), [words[3]], "video", {
			createId: idFactory(),
		});
		if (result.status !== "deleted") throw new Error(result.status);
		// "second" 3000-3600 sits at the start of the 1.5x clip: 400 ms of timeline.
		expect(result.removedMs).toBe(400);
		expect(result.state.clipRegions[0]).toMatchObject({
			id: "tail",
			startMs: 0,
			endMs: 600,
			sourceStartMs: 3600,
		});
		expect(result.state.clipRegions[1]).toMatchObject({
			id: "head",
			startMs: 600,
			endMs: 2600,
		});
	});

	it("refuses to cut every remaining frame", () => {
		const clips: ClipRegion[] = [
			{ id: "only", startMs: 0, endMs: 400, sourceStartMs: 1000, speed: 1 },
		];
		expect(
			deleteTranscriptWords(project({ clipRegions: clips }), [um], "video", {
				createId: idFactory(),
			}),
		).toEqual({ status: "empty-timeline" });
	});

	it("reports nothing to do for an empty selection", () => {
		expect(deleteTranscriptWords(project(), [], "video", { createId: idFactory() })).toEqual({
			status: "empty",
		});
	});

	it("produces a project that persists unchanged", () => {
		const result = deleteTranscriptWords(project(), [um, words[3]], "video", {
			createId: idFactory(),
		});
		if (result.status !== "deleted") throw new Error(result.status);
		const saved = normalizeProjectEditor({
			clipRegions: result.state.clipRegions,
			autoCaptions: result.state.autoCaptions,
		});
		// Normalization fills clip defaults (muted, showSourceAudio) but keeps every cut.
		expect(saved.clipRegions).toMatchObject(result.state.clipRegions);
		expect(saved.autoCaptions).toEqual(result.state.autoCaptions);
	});
});

describe("old projects", () => {
	it("normalize exactly as before: no transcript-edit fields are added", () => {
		const legacy = normalizeProjectEditor({
			clipRegions: CLIPS,
			autoCaptions: [CUES[1]],
		});
		expect(Object.keys(legacy).some((key) => key.toLowerCase().includes("transcript"))).toBe(
			false,
		);
		expect(legacy.clipRegions).toMatchObject(CLIPS);
		expect(legacy.autoCaptions).toEqual([CUES[1]]);
	});
});

describe("transcriptKeyAction", () => {
	const key = (key: string, modifiers: Partial<KeyboardEvent> = {}) => ({
		key,
		shiftKey: false,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		...modifiers,
	});
	it("maps Backspace to a caption delete and Shift+Backspace to a video cut", () => {
		expect(transcriptKeyAction(key("Backspace"), 1)).toBe("delete");
		expect(transcriptKeyAction(key("Delete"), 2)).toBe("delete");
		expect(transcriptKeyAction(key("Backspace", { shiftKey: true }), 1)).toBe("cut");
		expect(transcriptKeyAction(key("Backspace", { shiftKey: true, metaKey: true }), 1)).toBe(
			"delete",
		);
		expect(transcriptKeyAction(key("ArrowLeft"), 1)).toBe("previous");
		expect(transcriptKeyAction(key("ArrowRight"), 1)).toBe("next");
		expect(transcriptKeyAction(key("Backspace"), 0)).toBeNull();
		expect(transcriptKeyAction(key("Enter"), 1)).toBeNull();
	});

	it("selects inclusive ranges in either direction", () => {
		expect(selectWordRange(2, 4)).toEqual([2, 3, 4]);
		expect(selectWordRange(4, 2)).toEqual([2, 3, 4]);
	});

	it("steps the arrows past the edge of the whole selection (Cap)", () => {
		expect(stepWordSelection(new Set([3, 4, 5]), "next", 10)).toBe(6);
		expect(stepWordSelection(new Set([5, 3]), "previous", 10)).toBe(2);
		expect(stepWordSelection(new Set([0]), "previous", 10)).toBe(0);
		expect(stepWordSelection(new Set([9]), "next", 10)).toBe(9);
	});
});
