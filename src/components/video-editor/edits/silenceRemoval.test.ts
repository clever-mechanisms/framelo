import { describe, expect, it } from "vitest";
import { requiresClipTimelineRendering } from "@/lib/exporter/clipTimeline";
import { buildClipDecodeRuns } from "@/lib/exporter/videoTimelineSegments";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { projectCaptionCues } from "../captions/captionTimeline";
import {
	applySilenceRemoval,
	DEFAULT_SILENCE_REMOVAL_OPTIONS,
	isFillerWord,
	MAX_CUT_PADDING_MS,
	MIN_PLAYABLE_DURATION_MS,
	planFillerCuts,
	planSilenceCuts,
	planSilenceRemoval,
	previewSilenceRemoval,
	resolveSilenceAudioSources,
	type SilenceRemovalOptions,
} from "./silenceRemoval";
import { flattenTranscriptWords, type TranscriptEditState } from "./transcriptEdits";

function idFactory() {
	let next = 1;
	return () => `clip-new-${next++}`;
}

function w(text: string, startMs: number, endMs: number) {
	return { text, startMs, endMs };
}

const CUES: CaptionCue[] = [
	{
		id: "c1",
		startMs: 0,
		endMs: 2600,
		text: "Hello um world",
		words: [
			{ text: "Hello", startMs: 0, endMs: 800 },
			{ text: "um,", startMs: 1000, endMs: 1400, leadingSpace: true },
			{ text: "world", startMs: 1600, endMs: 2600, leadingSpace: true },
		],
	},
	{
		id: "c2",
		startMs: 5000,
		endMs: 6500,
		text: "second line",
		words: [
			{ text: "second", startMs: 5000, endMs: 5600 },
			{ text: "line", startMs: 5700, endMs: 6500, leadingSpace: true },
		],
	},
];

/** A 10 s recording: speech, then a 2.4 s pause, speech, then silence to the end. */
const SILENCES = [
	{ startMs: 2600, endMs: 5000 },
	{ startMs: 6500, endMs: 10_000 },
];
const DURATION_MS = 10_000;
const CLIPS: ClipRegion[] = [{ id: "clip-1", startMs: 0, endMs: DURATION_MS, speed: 1 }];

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

function plan(options: Partial<SilenceRemovalOptions> = {}, silences = SILENCES) {
	return planSilenceRemoval({
		silences,
		words: flattenTranscriptWords(CUES),
		durationMs: DURATION_MS,
		options: { ...DEFAULT_SILENCE_REMOVAL_OPTIONS, ...options },
	});
}

describe("isFillerWord (Cap tokens)", () => {
	it("matches um/uh/erm/er/ah/hmm in any repeat, ignoring case and punctuation", () => {
		for (const text of [
			"um",
			"Umm,",
			"uhh",
			"UH.",
			"erm",
			"er",
			"ahh",
			"hmm",
			"Hmmm?",
			"…um…",
		]) {
			expect(isFillerWord(text), text).toBe(true);
		}
	});

	it("leaves real words alone, including 'like'", () => {
		for (const text of ["umbrella", "under", "her", "error", "aha", "like", "hum", "oh", ""]) {
			expect(isFillerWord(text), text).toBe(false);
		}
	});
});

describe("planFillerCuts (Cap port)", () => {
	it("pads a filler by at most 80 ms, or half the gap, on each side", () => {
		const result = planFillerCuts(
			[w("so", 0, 900), w("um", 1000, 1400), w("yes", 1700, 2000)],
			3000,
		);
		// gap before 100 ms -> 50 ms pad; gap after 300 ms -> 80 ms pad.
		expect(result.ranges).toEqual([{ startMs: 950, endMs: 1480 }]);
		expect(result).toMatchObject({ fillerCount: 1, skippedCount: 0 });
		expect(MAX_CUT_PADDING_MS).toBe(80);
	});

	it("skips fillers that overlap other speech and merges touching cuts", () => {
		const result = planFillerCuts(
			[
				w("well", 0, 1000),
				w("uh", 900, 1100),
				w("um", 1200, 1400),
				w("hmm", 1400, 1600),
				w("ok", 2000, 2400),
			],
			3000,
		);
		expect(result.skippedCount).toBe(1);
		expect(result.fillerCount).toBe(3);
		expect(result.cuts.map((cut) => cut.word.text)).toEqual(["um", "hmm"]);
		expect(result.ranges).toEqual([{ startMs: 1150, endMs: 1680 }]);
	});

	it("cuts nothing when the fillers are the whole recording", () => {
		const result = planFillerCuts([w("um", 0, 1000)], 1000 + MIN_PLAYABLE_DURATION_MS - 1);
		expect(result.ranges).toEqual([]);
		expect(result).toMatchObject({ fillerCount: 1, skippedCount: 1 });
	});
});

describe("planSilenceCuts", () => {
	it("keeps 80 ms next to speech and cuts edge silences to the edge", () => {
		expect(
			planSilenceCuts(
				[
					{ startMs: 0, endMs: 1200 },
					{ startMs: 3000, endMs: 4500 },
					{ startMs: 9000, endMs: Number.POSITIVE_INFINITY },
				],
				{ minSilenceMs: 1000, durationMs: DURATION_MS },
			),
		).toEqual([
			{ startMs: 0, endMs: 1120 },
			{ startMs: 3080, endMs: 4420 },
			{ startMs: 9080, endMs: DURATION_MS },
		]);
	});

	it("only cuts pauses at least the chosen length", () => {
		const silences = [
			{ startMs: 1000, endMs: 1600 },
			{ startMs: 3000, endMs: 4200 },
			{ startMs: 6000, endMs: 8500 },
		];
		const count = (minSilenceMs: number) =>
			planSilenceCuts(silences, { minSilenceMs, durationMs: DURATION_MS }).length;
		expect([count(500), count(1000), count(2000)]).toEqual([3, 2, 1]);
	});

	it("ignores empty, inverted or out-of-range silences", () => {
		expect(
			planSilenceCuts(
				[
					{ startMs: 500, endMs: 500 },
					{ startMs: 900, endMs: 100 },
					{ startMs: 12_000, endMs: 15_000 },
				],
				{ minSilenceMs: 500, durationMs: DURATION_MS },
			),
		).toEqual([]);
	});
});

describe("planSilenceRemoval", () => {
	it("combines pauses and fillers and is deterministic", () => {
		const first = plan();
		expect(first).toEqual(plan());
		expect(first.silenceCuts).toEqual([
			{ startMs: 2680, endMs: 4920 },
			{ startMs: 6580, endMs: DURATION_MS },
		]);
		expect(first.fillerCuts.map((cut) => [cut.word.text, cut.startMs, cut.endMs])).toEqual([
			["um,", 920, 1480],
		]);
		expect(first.ranges).toEqual([
			{ startMs: 920, endMs: 1480 },
			{ startMs: 2680, endMs: 4920 },
			{ startMs: 6580, endMs: DURATION_MS },
		]);
	});

	it("plans only what is switched on, and fillers without detected silences", () => {
		expect(plan({ removeFillers: false }).fillerCuts).toEqual([]);
		expect(plan({ removeSilences: false }).silenceCuts).toEqual([]);
		expect(plan({}, []).ranges).toEqual([{ startMs: 920, endMs: 1480 }]);
		expect(
			planSilenceRemoval({
				silences: null,
				words: [],
				durationMs: DURATION_MS,
				options: DEFAULT_SILENCE_REMOVAL_OPTIONS,
			}).ranges,
		).toEqual([]);
	});
});

describe("planSilenceRemoval filler language", () => {
	const words = [
		w("Ich", 0, 300),
		w("äh,", 500, 800),
		w("komme", 1000, 1400),
		w("um", 1600, 1800),
		w("acht", 2000, 2400),
	];
	const fillersFor = (language?: Parameters<typeof planSilenceRemoval>[0]["language"]) =>
		planSilenceRemoval({
			silences: null,
			words,
			durationMs: 3000,
			options: DEFAULT_SILENCE_REMOVAL_OPTIONS,
			language,
		}).fillerCuts.map((cut) => cut.word.text);

	it("cuts the transcript language's fillers and leaves its real words", () => {
		// German "um" ("at") stays; "äh" goes.
		expect(fillersFor("de")).toEqual(["äh,"]);
		// Read as English (the default), "um" would be cut and "äh" missed.
		expect(fillersFor("en")).toEqual(["um"]);
		expect(fillersFor()).toEqual(["um"]);
		// Unknown language: only sounds that are no word in any language.
		expect(fillersFor(null)).toEqual(["äh,"]);
	});
});

describe("previewSilenceRemoval / applySilenceRemoval", () => {
	it("previews exactly what applying removes", () => {
		const removal = plan();
		const preview = previewSilenceRemoval(removal, CLIPS);
		expect(preview).toEqual({
			cutCount: 3,
			savedMs: 560 + 2240 + 3420,
			silenceCount: 2,
			fillerCount: 1,
			leavesNoVideo: false,
		});
		const result = applySilenceRemoval(project(), removal, { createId: idFactory() });
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.removedMs).toBe(preview.savedMs);
		expect(result.cutCount).toBe(preview.cutCount);
		expect(result.state.clipRegions).toEqual([
			{ id: "clip-1", startMs: 0, endMs: 920, speed: 1 },
			{ id: "clip-new-3", startMs: 920, endMs: 2120, sourceStartMs: 1480, speed: 1 },
			{ id: "clip-new-2", startMs: 2120, endMs: 3780, sourceStartMs: 4920, speed: 1 },
		]);
		expect(result.clipOrigins).toEqual({ "clip-new-2": "clip-1", "clip-new-3": "clip-1" });
	});

	it("drops the cut filler words from the captions so they are never shown", () => {
		const result = applySilenceRemoval(project(), plan(), { createId: idFactory() });
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.state.autoCaptions.map((cue) => cue.text)).toEqual([
			"Hello world",
			"second line",
		]);
		const projected = projectCaptionCues(result.state.autoCaptions, result.state.clipRegions);
		expect(projected.find((cue) => cue.sourceCueId === "c2")).toMatchObject({
			startMs: 2200,
			endMs: 3700,
		});
	});

	it("drops words heard inside a cut silence, and keeps words only touching one", () => {
		const cues: CaptionCue[] = [
			{
				id: "x",
				startMs: 0,
				endMs: 9000,
				text: "start Thanks end",
				words: [
					{ text: "start", startMs: 0, endMs: 2700 },
					{ text: "Thanks", startMs: 3000, endMs: 3500, leadingSpace: true },
					{ text: "end", startMs: 4950, endMs: 9000, leadingSpace: true },
				],
			},
		];
		const removal = planSilenceRemoval({
			silences: [{ startMs: 2600, endMs: 5000 }],
			words: flattenTranscriptWords(cues),
			durationMs: DURATION_MS,
			options: DEFAULT_SILENCE_REMOVAL_OPTIONS,
		});
		const result = applySilenceRemoval(project({ autoCaptions: cues }), removal, {
			createId: idFactory(),
		});
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.state.autoCaptions[0].text).toBe("start end");
	});

	it("maps cuts through trims, speed and reordered clips", () => {
		// Source 0-3000 plays at 2x after source 4000-10000, which is trimmed to 4000-8000.
		const clips: ClipRegion[] = [
			{ id: "late", startMs: 0, endMs: 4000, sourceStartMs: 4000, speed: 1 },
			{ id: "early", startMs: 4000, endMs: 5500, sourceStartMs: 0, speed: 2 },
		];
		const removal = plan();
		const preview = previewSilenceRemoval(removal, clips);
		// Filler 920-1480 at 2x = 280 ms; pause 4000-4920 = 920 ms; pause 6580-8000 = 1420 ms.
		// The early clip's 2680-3000 part of the first pause = 160 ms at 2x.
		expect(preview).toEqual({
			cutCount: 4,
			savedMs: 920 + 1420 + 280 + 160,
			silenceCount: 2,
			fillerCount: 1,
			leavesNoVideo: false,
		});
		const result = applySilenceRemoval(project({ clipRegions: clips }), removal, {
			createId: idFactory(),
		});
		if (result.status !== "cut") throw new Error(result.status);
		expect(result.removedMs).toBe(preview.savedMs);
		const end = Math.max(...result.state.clipRegions.map((clip) => clip.endMs));
		expect(end).toBe(5500 - preview.savedMs);
	});

	it("counts nothing once everything is cut, so a second click does nothing", () => {
		const removal = plan();
		const first = applySilenceRemoval(project(), removal, { createId: idFactory() });
		if (first.status !== "cut") throw new Error(first.status);
		expect(previewSilenceRemoval(removal, first.state.clipRegions).cutCount).toBe(0);
		expect(applySilenceRemoval(first.state, removal, { createId: idFactory() })).toEqual({
			status: "unchanged",
		});
	});

	it("refuses a removal that would leave no video, or less than 50 ms of it", () => {
		const silentThroughout = planSilenceRemoval({
			silences: [{ startMs: 0, endMs: Number.POSITIVE_INFINITY }],
			words: [],
			durationMs: DURATION_MS,
			options: DEFAULT_SILENCE_REMOVAL_OPTIONS,
		});
		// The preview already says so, so the button is never offered for a silent recording.
		expect(previewSilenceRemoval(silentThroughout, CLIPS)).toMatchObject({
			cutCount: 1,
			savedMs: DURATION_MS,
			leavesNoVideo: true,
		});
		expect(applySilenceRemoval(project(), silentThroughout, { createId: idFactory() })).toEqual(
			{ status: "empty-timeline" },
		);
		const almostAll = {
			ranges: [{ startMs: 0, endMs: DURATION_MS - MIN_PLAYABLE_DURATION_MS + 10 }],
			silenceCuts: [],
			fillerCuts: [],
			skippedFillers: 0,
		};
		expect(previewSilenceRemoval(almostAll, CLIPS).leavesNoVideo).toBe(true);
		expect(applySilenceRemoval(project(), almostAll, { createId: idFactory() })).toEqual({
			status: "empty-timeline",
		});
		// Exactly 50 ms left is still allowed, by the preview and by apply.
		const leaves50 = { ...almostAll, ranges: [{ startMs: 0, endMs: DURATION_MS - 50 }] };
		expect(previewSilenceRemoval(leaves50, CLIPS).leavesNoVideo).toBe(false);
		expect(applySilenceRemoval(project(), leaves50, { createId: idFactory() }).status).toBe(
			"cut",
		);
	});

	it("feeds both exporters a decode plan that skips the removed spans", () => {
		const result = applySilenceRemoval(project(), plan(), { createId: idFactory() });
		if (result.status !== "cut") throw new Error(result.status);
		// The exporter reads this decode plan.
		expect(requiresClipTimelineRendering(result.state.clipRegions)).toBe(true);
		expect(buildClipDecodeRuns(result.state.clipRegions)).toEqual([
			[
				{ startSec: 0, endSec: 0.92, speed: 1, outputStartSec: 0, outputEndSec: 0.92 },
				{
					startSec: 1.48,
					endSec: 2.68,
					speed: 1,
					outputStartSec: 0.92,
					outputEndSec: 2.12,
				},
				{
					startSec: 4.92,
					endSec: 6.58,
					speed: 1,
					outputStartSec: 2.12,
					outputEndSec: 3.78,
				},
			],
		]);
	});

	it("produces a project that persists unchanged", () => {
		const result = applySilenceRemoval(project(), plan(), { createId: idFactory() });
		if (result.status !== "cut") throw new Error(result.status);
		const saved = normalizeProjectEditor({
			clipRegions: result.state.clipRegions,
			autoCaptions: result.state.autoCaptions,
		});
		expect(saved.clipRegions).toMatchObject(result.state.clipRegions);
		expect(saved.autoCaptions).toEqual(result.state.autoCaptions);
	});
});

describe("old projects", () => {
	it("normalize exactly as before: no silence-removal fields are added", () => {
		const legacy = normalizeProjectEditor({ clipRegions: CLIPS, autoCaptions: CUES });
		expect(Object.keys(legacy).some((key) => /silence|filler/i.test(key))).toBe(false);
		expect(legacy.clipRegions).toMatchObject(CLIPS);
		expect(legacy.autoCaptions).toEqual(CUES);
	});
});

describe("resolveSilenceAudioSources", () => {
	const video = "/rec/recording-1.mp4";

	it("uses the recording's own track when it has no sidecars", () => {
		expect(
			resolveSilenceAudioSources({
				videoResource: video,
				fallbackPaths: [],
				startDelayMsByPath: {},
			}),
		).toEqual([{ path: video, startDelayMs: 0 }]);
	});

	it("uses the sidecars playback and export mix, with their start delays", () => {
		const system = "/rec/recording-1.system.m4a";
		const mic = "/rec/recording-1.mic.m4a";
		expect(
			resolveSilenceAudioSources({
				videoResource: video,
				fallbackPaths: [system, mic],
				startDelayMsByPath: { [mic]: 240 },
			}),
		).toEqual([
			{ path: system, startDelayMs: 0 },
			{ path: mic, startDelayMs: 240 },
		]);
		// A microphone-only sidecar is mixed with the recording's own track.
		expect(
			resolveSilenceAudioSources({
				videoResource: video,
				fallbackPaths: [mic],
				startDelayMsByPath: {},
			}),
		).toEqual([
			{ path: video, startDelayMs: 0 },
			{ path: mic, startDelayMs: 0 },
		]);
	});

	it("leaves out tracks turned down to 0 and needs a local video", () => {
		const system = "/rec/recording-1.system.m4a";
		const mic = "/rec/recording-1.mic.m4a";
		expect(
			resolveSilenceAudioSources({
				videoResource: video,
				fallbackPaths: [system, mic],
				startDelayMsByPath: {},
				trackSettings: { system: { volume: 0, normalize: false } },
			}),
		).toEqual([{ path: mic, startDelayMs: 0 }]);
		expect(
			resolveSilenceAudioSources({
				videoResource: null,
				fallbackPaths: [mic],
				startDelayMsByPath: {},
			}),
		).toEqual([]);
	});
});
