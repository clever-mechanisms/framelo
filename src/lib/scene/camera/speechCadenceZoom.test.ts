import { describe, expect, it } from "vitest";
import type {
	VisionFrameAnalysis,
	VisionNormalizedRect,
} from "../../../../shared/ipc/contract/vision";
import type { CaptionCuePayload } from "../../../../shared/ipc/types";
import { ZOOM_DEPTH_SCALES, type ZoomRegion } from "../model/zoom";
import { buildEditorialAiZoomPlan, paceZoomRegionToSpeech } from "./speechCadenceZoom";
import { buildSpeechClauses, detectDeicticCues } from "./speechClauses";
import { snapZoomToVisionEdges } from "./visionEdgeSnap";

const cue = (text: string, startMs = 1000, endMs = 2500): CaptionCuePayload => ({
	id: "cue-" + startMs,
	text,
	startMs,
	endMs,
});
const region = (startMs: number, endMs: number, id = "existing"): ZoomRegion => ({
	id,
	startMs,
	endMs,
	mode: "auto",
	depth: 3,
	focus: { cx: 0.5, cy: 0.5 },
});
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const labelBox = rect(0.55, 0.44, 0.08, 0.04);
const vision = (text = "Export", box = labelBox): VisionFrameAnalysis => ({
	timeMs: 1800,
	width: 1280,
	height: 720,
	textBlocks: [{ text, confidence: 0.96, rect: box }],
	rectangles: [],
});
const plan = (input: Partial<Parameters<typeof buildEditorialAiZoomPlan>[0]>) =>
	buildEditorialAiZoomPlan({ totalMs: 10000, cues: [], ...input });

describe("speech pacing", () => {
	it("aligns a synthesized clause onset and holds to its first natural pause", () => {
		const r = plan({
			cues: [cue("now click here"), cue("continue", 2800, 3400)],
			candidates: [region(1450, 1900)],
		});
		expect(r.regions[0]).toMatchObject({
			startMs: 1000,
			endMs: 2620,
			provenance: ["deictic-boost", "speech-paced"],
		});
		expect(r.summary.speechPacedCount).toBe(1);
	});

	it("sorts word timestamps and splits on a real intra-cue gap or punctuation plus 180ms", () => {
		const words = [
			{ text: "third", startMs: 980, endMs: 1350 },
			{ text: "first;", startMs: 0, endMs: 200 },
			{ text: "second", startMs: 380, endMs: 680 },
		];
		const cues = [{ ...cue("first; second third", 0, 1350), words }];
		expect(buildSpeechClauses(cues).map((c) => c.text)).toEqual(["first;", "second", "third"]);
		expect(plan({ cues, candidates: [region(100, 185)] }).regions[0]).toMatchObject({
			startMs: 0,
			endMs: 320,
		});
	});

	it("does not extend an end already in a pause or rewind past the lead-in limit", () => {
		const candidates = [region(1700, 2650)];
		expect(plan({ cues: [cue("testing speech")], candidates }).regions[0]).toMatchObject({
			...candidates[0],
			provenance: [],
		});
	});

	it("caps extension by the requested duration, next zoom and video end", () => {
		const cues = [cue("a continuous sentence", 0, 9000)];
		const candidates = [region(1000, 1800), region(2100, 2350, "next")];
		const options = { maxPauseExtendMs: 400 };
		const r = plan({ cues, candidates, options, totalMs: 2700 }).regions;
		expect(r[0].endMs).toBe(2040);
		expect(r[1].endMs).toBe(2700);
		expect(plan({ cues, candidates: [candidates[0]], options }).regions[0].endMs).toBe(2200);
	});

	it("discards empty or invalid cues and synthesizes timestamps for unusable words", () => {
		const clauses = buildSpeechClauses([
			cue("", 0, 0),
			{
				...cue("Motion blur", 100, 500),
				words: [{ text: "noise", startMs: NaN, endMs: 300 }],
			},
		]);
		expect(clauses[0].words.map((w) => [w.startMs, w.endMs])).toEqual([
			[100, 300],
			[300, 500],
		]);
	});
});

describe("deictic emphasis", () => {
	it.each([
		["Look HERE! Click on this, for example.", ["look here", "click on", "for example"]],
		["SCHAU hier, zum Beispiel.", ["schau hier", "zum beispiel"]],
		["MIRA AQUÍ, por ejemplo.", ["mira aqui", "por ejemplo"]],
		["Regarde ici, par exemple.", ["regarde ici", "par exemple"]],
	])("recognizes complete phrases in %s", (text, expected) => {
		expect(
			detectDeicticCues(buildSpeechClauses([cue(String(text))])).map((h) => h.phrase),
		).toEqual(expected);
	});
	it("uses actual phrase times and promotes a nearby hover with zero clicks", () => {
		const cursorTelemetry = [0, 100, 200, 300, 400].map((t) => ({
			timeMs: 1200 + t,
			cx: 0.15,
			cy: 0.73,
		}));
		const r = plan({ cues: [cue("now look here please", 1000, 3000)], cursorTelemetry });
		expect(r.deicticHits[0]).toMatchObject({ startMs: 1500, endMs: 2500 });
		expect(r.regions[0]).toMatchObject({
			startMs: 1000,
			endMs: 3120,
			focus: { cx: 0.15, cy: 0.73 },
			mode: "manual",
		});
		expect(r.summary).toMatchObject({ deicticBoostedCount: 1, createdFromSpeechCount: 1 });
	});
	it("boosts the nearest existing region and respects the opt-out", () => {
		const candidates = [region(100, 700), region(1100, 1500, "near")];
		const input = {
			cues: [cue("click on it")],
			candidates,
			dwellCandidates: [{ timeMs: 1300, focus: { cx: 0.1, cy: 0.2 } }],
		};
		const r = plan(input);
		expect(
			r.regions.filter((z) => z.provenance.includes("deictic-boost")).map((z) => z.id),
		).toEqual(["near"]);
		expect(r.summary.createdFromSpeechCount).toBe(0);
		expect(
			plan({ ...input, options: { enableDeicticBoost: false } }).summary.deicticBoostedCount,
		).toBe(0);
	});
	it("uses explicit dwell intervals but skips distant activity", () => {
		const input = {
			cues: [cue("notice this")],
			dwellCandidates: [{ timeMs: 20, durationMs: 1200, focus: { cx: 0.8, cy: 0.1 } }],
		};
		expect(plan(input).regions).toHaveLength(1);
		expect(plan({ ...input, cues: [cue("notice this", 7000, 8900)] }).regions).toHaveLength(0);
	});
});

describe("spoken UI labels", () => {
	it.each([
		["open Motion blur", "Motion blur"],
		["click Export", "Export"],
		["under Settings", "Settlngs"],
		["open UI", "UI"],
		["4K", "4K"],
	])("frames %s from OCR", (text, ocr) => {
		const r = plan({ cues: [cue(text)], visionFrames: [vision(ocr)] });
		expect(r.regions[0]).toMatchObject({
			matchedLabel: ocr,
			mode: "manual",
			depth: 6,
			focus: { cx: labelBox.x + labelBox.width / 2, cy: labelBox.y + labelBox.height / 2 },
		});
		expect(r.summary).toMatchObject({
			ocrMatchedCount: 1,
			createdFromSpeechCount: 1,
			visionFramesUsed: 1,
		});
	});
	it.each([
		"the",
		"and",
		"this",
		"les",
		"una",
		"der",
		"ai",
	])("ignores generic or short tokens like %s", (text) => {
		expect(plan({ cues: [cue(text)], visionFrames: [vision(text)] }).regions).toEqual([]);
	});
	it("refines an existing zoom to fit the surrounding control and keeps its ID", () => {
		const frame = vision("Motion blur");
		frame.rectangles = [{ confidence: 0.92, rect: rect(0.42, 0.3, 0.31, 0.3) }];
		const r = plan({
			cues: [cue("open motion blur")],
			candidates: [region(1100, 2300)],
			visionFrames: [frame],
		});
		expect(r.regions[0]).toMatchObject({
			id: "existing",
			mode: "manual",
			depth: 4,
			matchedLabel: "Motion blur",
		});
		expect(r.regions[0].focus.cx).toBeCloseTo(0.575);
		expect(r.summary.createdFromSpeechCount).toBe(0);
	});
	it("preserves a distant high-confidence focus and refines a low-confidence one", () => {
		const candidate = { ...region(1000, 2400), focus: { cx: 0.02, cy: 0.03 } };
		const input = { cues: [cue("click Export")], visionFrames: [vision()] };
		expect(plan({ ...input, candidates: [candidate] }).summary.ocrMatchedCount).toBe(0);
		expect(
			plan({ ...input, candidates: [{ ...candidate, confidence: 0.2 }] }).summary
				.ocrMatchedCount,
		).toBe(1);
	});
	it("ignores distant, failed and low-confidence frames and ambiguous duplicate labels", () => {
		const frame = vision();
		const bad = [
			{ ...frame, timeMs: 9000 },
			{ ...frame, error: "unreadable" },
			{ ...frame, timeMs: 1700, textBlocks: [{ ...frame.textBlocks[0], confidence: 0.1 }] },
		];
		expect(plan({ cues: [cue("click Export")], visionFrames: bad }).regions).toEqual([]);
		frame.textBlocks.push({ ...frame.textBlocks[0], rect: rect(0.1, 0.1, 0.1, 0.1) });
		expect(plan({ cues: [cue("click Export")], visionFrames: [frame] }).regions).toEqual([]);
	});
});

function edges({ focus, depth }: Pick<ZoomRegion, "focus" | "depth">) {
	const size = 1 / ZOOM_DEPTH_SCALES[depth];
	const x = Math.min(1 - size, Math.max(0, focus.cx - size / 2));
	const y = Math.min(1 - size, Math.max(0, focus.cy - size / 2));
	return { left: x, right: x + size, top: y, bottom: y + size };
}
function expectEnclosed(box: VisionNormalizedRect, r: Pick<ZoomRegion, "focus" | "depth">) {
	const view = edges(r);
	expect(view.left).toBeLessThanOrEqual(box.x + 1e-8);
	expect(view.top).toBeLessThanOrEqual(box.y + 1e-8);
	expect(view.right).toBeGreaterThanOrEqual(box.x + box.width - 1e-8);
	expect(view.bottom).toBeGreaterThanOrEqual(box.y + box.height - 1e-8);
}
describe("text and card edges", () => {
	it.each([
		rect(0.73, 0.46, 0.07, 0.03),
		rect(0.2, 0.46, 0.07, 0.03),
		rect(0.47, 0.75, 0.06, 0.06),
		rect(0.47, 0.19, 0.06, 0.06),
	])("encloses a clipped line and preserves the original focus", (box) => {
		const r = region(0, 1000);
		const snapped = snapZoomToVisionEdges(r, vision("Export", box));
		expect(snapped.depth).toBe(r.depth);
		expectEnclosed(box, snapped);
		expectEnclosed(rect(0.5, 0.5, 0, 0), snapped);
	});
	it("backs off a single depth to preserve both card borders", () => {
		const card = rect(0.25, 0.37, 0.5, 0.26);
		const frame = {
			...vision(),
			textBlocks: [],
			rectangles: [{ confidence: 0.9, rect: card }],
		};
		const snapped = snapZoomToVisionEdges({ ...region(0, 1000), depth: 4 }, frame);
		expect(snapped.depth).toBe(3);
		expectEnclosed(card, snapped);
	});
	it("keeps an unclipped camera position and ignores unfocused cards", () => {
		const r = { ...region(0, 1000), focus: { cx: 0, cy: 0 } };
		const frame = {
			...vision("left", rect(0, 0, 0.08, 0.03)),
			rectangles: [{ confidence: 1, rect: rect(0.52, 0.52, 0.1, 0.1) }],
		};
		expect(snapZoomToVisionEdges(r, frame)).toBe(r);
	});
});

it("combines provenance and returns a bounded, ordered, non-overlapping edit with accurate counts", () => {
	const frame = vision();
	const candidates = [region(4800, 11000, "last"), region(-100, 850, "first")];
	const cues = [cue("look here click Export", 1300, 2600), cue("next step", 4500, 5100)];
	const r = plan({
		totalMs: 6000,
		cues,
		candidates,
		visionFrames: [frame],
		dwellCandidates: [{ timeMs: 1300, focus: { cx: 0.5, cy: 0.5 } }],
	});
	expect(r.regions.map((z) => z.id)).toEqual(["first", "last"]);
	expect(r.regions[0].startMs).toBe(0);
	expect(r.regions[0].endMs).toBeLessThanOrEqual(r.regions[1].startMs);
	expect(r.regions[1].endMs).toBe(6000);
	expect(r.summary).toEqual({
		totalRegions: 2,
		speechPacedCount: 2,
		deicticBoostedCount: 1,
		ocrMatchedCount: 1,
		edgeSnappedCount: 0,
		createdFromSpeechCount: 0,
		visionFramesUsed: 1,
	});
	expect(candidates[1]).toEqual(region(-100, 850, "first"));
});

it("uses the frame at the spoken label and preserves an earlier unrelated edit in a long clause", () => {
	const early = region(0, 2000);
	const words = [
		{ text: "we", startMs: 0, endMs: 4000 },
		{ text: "can", startMs: 4000, endMs: 8000 },
		{ text: "open", startMs: 8000, endMs: 9500 },
		{ text: "Settings", startMs: 9500, endMs: 10500 },
	];
	const result = plan({
		totalMs: 12000,
		cues: [{ ...cue("we can open Settings", 0, 10500), words }],
		candidates: [early],
		visionFrames: [
			{ ...vision("Nothing"), timeMs: 2000 },
			{ ...vision("Settings"), timeMs: 10000 },
		],
	});
	expect(result.regions.map((r) => r.matchedLabel)).toEqual([undefined, "Settings"]);
	expect(result.regions[0].endMs).toBe(early.endMs);
	expect(result.regions[1].startMs).toBeGreaterThanOrEqual(early.endMs + 60);
});

it("respects the hold cap and a following zoom even after a deictic boost", () => {
	const result = plan({
		cues: [cue("look here then keep talking", 0, 9000)],
		candidates: [region(0, 900), region(1450, 2000, "next")],
		options: { maxPauseExtendMs: 400 },
	});
	expect(result.regions[0].endMs).toBeLessThanOrEqual(1300);
	expect(result.regions[0].endMs).toBeLessThan(result.regions[1].startMs);
});

it("encloses two lines crossing different edges without stepping down for a full-screen window", () => {
	const right = rect(0.73, 0.46, 0.07, 0.03);
	const bottom = rect(0.47, 0.75, 0.06, 0.06);
	const frame = vision("right", right);
	frame.textBlocks.push({ ...frame.textBlocks[0], text: "bottom", rect: bottom });
	frame.rectangles.push({ confidence: 1, rect: rect(0, 0, 1, 1) });
	const r = region(0, 1000);
	const snapped = snapZoomToVisionEdges(r, frame);
	expect(snapped.depth).toBe(r.depth);
	expectEnclosed(right, snapped);
	expectEnclosed(bottom, snapped);
	const result = plan({ candidates: [r], visionFrames: [frame] });
	expect(result.summary.edgeSnappedCount).toBe(1);
	expect(result.regions[0].mode).toBe("manual");
});

it("treats the exact onset after a pause as a natural cut", () => {
	const regionAtPause = region(0, 2000);
	const clauses = buildSpeechClauses([cue("first", 0, 1600), cue("second", 2000, 3000)]);
	expect(paceZoomRegionToSpeech(regionAtPause, clauses, {}, 0, 6000)).toEqual({
		startMs: 0,
		endMs: 2000,
	});
});

it("evaluates continuous scale in vision edge-snapping and clears stale scale when depth changes or OCR matches", () => {
	const card = rect(0.25, 0.37, 0.5, 0.26);
	const frame = vision("Export", rect(0.46, 0.48, 0.08, 0.04));
	frame.rectangles = [{ confidence: 0.95, rect: card }];
	const continuous = { ...region(0, 1000), depth: 3 as const, scale: 3.2 };
	const snapped = snapZoomToVisionEdges(continuous, frame);
	expect(snapped.depth).toBe(2);
	expect(snapped.scale).toBeUndefined();

	const ocrResult = plan({
		cues: [cue("click Export")],
		candidates: [{ ...region(1100, 2300), depth: 5, scale: 3.8 }],
		visionFrames: [frame],
	});
	expect(ocrResult.regions[0].scale).toBeUndefined();
});
