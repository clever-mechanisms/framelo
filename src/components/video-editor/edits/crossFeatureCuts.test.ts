import { describe, expect, it } from "vitest";
import { buildKeystrokeOverlayData, DEFAULT_KEYSTROKE_OVERLAY } from "@/lib/keystrokeOverlay";
import type { KeystrokeEvent } from "@/lib/keystrokes";
import type { EditorHistorySnapshot } from "@/lib/project/editorHistory";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { CaptionCue } from "@/lib/scene/model/captions";
import { projectCaptionCues } from "../captions/captionTimeline";
import { applySilenceRemoval, planSilenceRemoval } from "./silenceRemoval";
import {
	deleteTranscriptWords,
	flattenTranscriptWords,
	type TranscriptEditState,
} from "./transcriptEdits";

/*
 * Cross-feature check: a transcript cut (B5) and a silence cut (B6) on a project that uses the
 * timeline zoom (B1), the keystroke overlay (B2), animated text (B3) and keyframed masks (B8).
 * Everything after the cut must move with the footage; nothing before it may change.
 */

const style = {
	color: "#ffffff",
	backgroundColor: "transparent",
	fontSize: 32,
	fontFamily: "sans-serif",
	fontWeight: "bold",
	fontStyle: "normal",
	textDecoration: "none",
	textAlign: "center",
	borderRadius: 8,
} as AnnotationRegion["style"];

function words(startMs: number, text: string) {
	return text.split(" ").map((word, index) => ({
		text: word,
		startMs: startMs + index * 400,
		endMs: startMs + index * 400 + 330,
		leadingSpace: index > 0,
	}));
}

function cue(id: string, startMs: number, text: string): CaptionCue {
	const timed = words(startMs, text);
	return { id, startMs, endMs: timed[timed.length - 1].endMs, text, words: timed };
}

function project(): TranscriptEditState {
	return {
		clipRegions: [{ id: "clip-1", startMs: 0, endMs: 12000, speed: 1 }],
		zoomRegions: [
			{
				id: "zoom-1",
				startMs: 2000,
				endMs: 7000,
				depth: 3,
				focus: { cx: 0.45, cy: 0.5 },
				mode: "manual",
			},
		],
		// As the editor holds them: loaded through the project normalizer.
		annotationRegions: normalizeProjectEditor({
			annotationRegions: [
				{
					id: "title",
					startMs: 1500,
					endMs: 9500,
					type: "text",
					content: "Title",
					textContent: "Title",
					position: { x: 25, y: 8 },
					size: { width: 50, height: 20 },
					style,
					zIndex: 1,
					textFx: { animationIn: "slideUp", animationInDuration: 1, shadow: 0.35 },
				},
				{
					id: "pix",
					startMs: 1000,
					endMs: 9500,
					type: "blur",
					content: "",
					position: { x: 30, y: 40 },
					size: { width: 16, height: 18 },
					style,
					zIndex: 2,
					blurIntensity: 20,
					mask: {
						effect: "pixelate",
						amount: 24,
						feather: 0.1,
						darkness: 0.5,
						intensity: 1,
						fadeMs: 150,
						keyframes: {
							position: [
								{ timeMs: 0, x: 30, y: 40 },
								{ timeMs: 6000, x: 50, y: 50 },
							],
							size: [],
							intensity: [],
						},
					},
				},
			] as AnnotationRegion[],
		}).annotationRegions,
		audioRegions: [],
		autoCaptions: [
			cue("cue-1", 2500, "this caption sits at the bottom"),
			cue("cue-2", 7400, "second caption um right here"),
		],
	};
}

const keystrokes: KeystrokeEvent[] = [..."hello world"].flatMap((ch, index) => {
	const timeMs = 3000 + index * 90;
	const code = ch === " " ? "Space" : `Key${ch.toUpperCase()}`;
	return [
		{ timeMs, type: "down" as const, code, key: ch, modifiers: [] },
		{ timeMs: timeMs + 40, type: "up" as const, code, key: ch, modifiers: [] },
	];
});

const ids = () => {
	let next = 100;
	return () => `clip-${next++}`;
};

function keyGroups(state: TranscriptEditState) {
	return (
		buildKeystrokeOverlayData(keystrokes, {
			clips: state.clipRegions,
			settings: { ...DEFAULT_KEYSTROKE_OVERLAY, enabled: true },
		})?.segments.map((segment) => ({ startMs: segment.startMs, text: segment.text })) ?? []
	);
}

/** Every region the cut touched is in an undo snapshot, so one undo restores all of it. */
const HISTORY_FIELDS: (keyof EditorHistorySnapshot)[] = [
	"clipRegions",
	"zoomRegions",
	"annotationRegions",
	"audioRegions",
	"autoCaptions",
];

function expectRippledBy(before: TranscriptEditState, after: TranscriptEditState, removed: number) {
	expect(after.zoomRegions[0]).toMatchObject({ startMs: 2000, endMs: 7000 - removed });
	const [title, pix] = after.annotationRegions;
	expect(title).toMatchObject({ startMs: 1500, endMs: 9500 - removed });
	expect(title.textFx).toEqual(before.annotationRegions[0].textFx);
	expect(pix).toMatchObject({ startMs: 1000, endMs: 9500 - removed });
	expect(pix.mask?.keyframes.position.map((key) => key.timeMs)).toEqual([0, 6000 - removed]);

	// Captions are source time: words after the cut play `removed` ms earlier.
	const projected = projectCaptionCues(after.autoCaptions, after.clipRegions);
	const lastCue = projected[projected.length - 1];
	expect(lastCue.startMs).toBe(7400 - removed);

	for (const field of Object.keys(after) as (keyof TranscriptEditState)[]) {
		if (after[field] !== before[field]) expect(HISTORY_FIELDS).toContain(field);
	}

	// The saved project reloads with the same timeline (mask keys and text fx survive).
	const reloaded = normalizeProjectEditor({ ...after });
	expect(reloaded.annotationRegions).toEqual(after.annotationRegions);
	expect(reloaded.zoomRegions).toEqual(after.zoomRegions);
}

describe("transcript and silence cuts across features", () => {
	it("a transcript cut ripples zoom, text fx, mask keys, captions and keystrokes", () => {
		const before = project();
		const word = flattenTranscriptWords(before.autoCaptions).find((w) => w.text === "caption");
		if (!word) throw new Error("no word");
		const result = deleteTranscriptWords(before, [word], "video", { createId: ids() });
		if (result.status !== "deleted") throw new Error(result.status);
		expect(result.removedMs).toBe(330);
		const after = result.state;
		expectRippledBy(before, after, 330);
		expect(after.autoCaptions[0].text).toBe("this sits at the bottom");

		// Keys are source time: those typed inside 2900-3230 ms are gone, the rest move up.
		expect(keyGroups(before)).toEqual([
			{ startMs: 3000, text: "hello" },
			{ startMs: 3540, text: "world" },
		]);
		expect(keyGroups(after)).toEqual([
			{ startMs: 2940, text: "lo" },
			{ startMs: 3210, text: "world" },
		]);
	});

	it("a silence cut does the same and drops the words heard inside it", () => {
		const before = project();
		const plan = planSilenceRemoval({
			silences: [{ startMs: 5000, endMs: 7000 }],
			words: flattenTranscriptWords(before.autoCaptions),
			durationMs: 12000,
			options: { removeSilences: true, removeFillers: true, minSilenceMs: 1000 },
		});
		const result = applySilenceRemoval(before, plan, { createId: ids() });
		if (result.status !== "cut") throw new Error(result.status);
		const removed = result.removedMs;
		// 5000-7000 kept 80 ms next to sound on both sides, plus the "um" filler cut.
		expect(removed).toBeGreaterThan(1800);
		expect(result.state.autoCaptions[1].text).not.toContain("um");
		// The silence lies after every key, so the keys stay where they were.
		expect(keyGroups(result.state)).toEqual(keyGroups(before));
		const [title, pix] = result.state.annotationRegions;
		expect(title.endMs).toBe(9500 - removed);
		expect(title.textFx).toEqual(before.annotationRegions[0].textFx);
		const lastKey = pix.mask?.keyframes.position[1].timeMs ?? 0;
		// The 6000 ms key sits inside the cut (7000 ms on the timeline): it lands at the join.
		expect(lastKey).toBeGreaterThan(0);
		expect(lastKey).toBeLessThan(6000);
		expect(result.state.zoomRegions[0].startMs).toBe(2000);
		expect(result.state.zoomRegions[0].endMs).toBeLessThan(7000);
		for (const field of Object.keys(result.state) as (keyof TranscriptEditState)[]) {
			if (result.state[field] !== before[field]) expect(HISTORY_FIELDS).toContain(field);
		}
	});
});
