import { describe, expect, it } from "vitest";
import { type CaptionCue, DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { buildActiveCaptionLayout } from "./captionLayout";
import { flattenCaptionWords, smoothCueWordTimings } from "./captionWords";

describe("flattenCaptionWords", () => {
	it("forces a break at every cue boundary so each phrase shows on its own", () => {
		const cues: CaptionCue[] = [
			{
				id: "a",
				startMs: 0,
				endMs: 1_000,
				text: "hello world",
				words: [
					{ text: "hello", startMs: 0, endMs: 500 },
					{ text: "world", startMs: 500, endMs: 1_000, leadingSpace: true },
				],
			},
			{
				// back-to-back with cue "a" (no gap) — would previously be re-packed by width
				id: "b",
				startMs: 1_000,
				endMs: 2_000,
				text: "next one",
				words: [
					{ text: "next", startMs: 1_000, endMs: 1_500 },
					{ text: "one", startMs: 1_500, endMs: 2_000, leadingSpace: true },
				],
			},
		];

		const flattened = flattenCaptionWords(cues);
		const firstWordOfSecondCue = flattened.find(
			(word) => word.cueId === "b" && word.cueWordIndex === 0,
		);

		expect(firstWordOfSecondCue?.forcedBreakBefore).toBe(true);
		expect(firstWordOfSecondCue?.leadingSpace).toBe(false);
		// the very first word of the first cue never forces a break
		expect(flattened[0].forcedBreakBefore).toBe(false);
	});

	it("interpolates character-weighted timings when Whisper word timings are missing", () => {
		const cues: CaptionCue[] = [
			{
				id: "no-words",
				startMs: 1_000,
				endMs: 3_000,
				text: "I extraordinarily love it",
			},
		];

		const flattened = flattenCaptionWords(cues);
		expect(flattened).toHaveLength(4);
		expect(flattened.every((word) => !word.hasRealTiming)).toBe(true);
		expect(flattened[0].startMs).toBe(1_000);
		expect(flattened.at(-1)?.endMs).toBe(3_000);

		const shortDuration = flattened[0].endMs - flattened[0].startMs;
		const longDuration = flattened[1].endMs - flattened[1].startMs;
		expect(longDuration).toBeGreaterThan(shortDuration * 5);

		for (let index = 1; index < flattened.length; index += 1) {
			expect(flattened[index].startMs).toBeCloseTo(flattened[index - 1].endMs);
			expect(flattened[index].endMs).toBeGreaterThan(flattened[index].startMs);
		}
	});
});

describe("smoothCueWordTimings", () => {
	it("smooths overlapping, inverted and zero-duration Whisper timings into monotonic spans", () => {
		const { spans, hasRealTiming } = smoothCueWordTimings(
			[
				{ text: "Hello", startMs: 100, endMs: 800 },
				{ text: "world", startMs: 400, endMs: 400 },
				{ text: "today", startMs: 350, endMs: 950 },
				{ text: "friends", startMs: 990, endMs: 990 },
			],
			0,
			1_000,
		);

		expect(hasRealTiming).toBe(true);
		expect(spans[0].startMs).toBe(0);
		expect(spans.at(-1)?.endMs).toBe(1_000);
		for (let index = 0; index < spans.length; index += 1) {
			expect(spans[index].endMs).toBeGreaterThan(spans[index].startMs);
			if (index > 0) {
				expect(spans[index].startMs).toBe(spans[index - 1].endMs);
			}
		}
	});

	it("falls back to character-weighted spans when Whisper timings collapse to one point", () => {
		const { spans, hasRealTiming } = smoothCueWordTimings(
			[
				{ text: "a", startMs: 500, endMs: 505 },
				{ text: "wonderful", startMs: 505, endMs: 510 },
				{ text: "day", startMs: 510, endMs: 512 },
			],
			0,
			2_000,
		);

		expect(hasRealTiming).toBe(false);
		expect(spans[0].startMs).toBe(0);
		expect(spans.at(-1)?.endMs).toBe(2_000);
		expect(spans[1].endMs - spans[1].startMs).toBeGreaterThan(
			spans[0].endMs - spans[0].startMs,
		);
	});
});

describe("buildActiveCaptionLayout uppercase measurement", () => {
	it("measures uppercase text width without mutating editable caption text", () => {
		const measured: string[] = [];
		const layout = buildActiveCaptionLayout({
			cues: [{ id: "c1", startMs: 0, endMs: 1_000, text: "hello world" }],
			timeMs: 300,
			settings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true, uppercase: true },
			maxWidthPx: 500,
			measureText: (text) => {
				measured.push(text);
				return text.length * 10;
			},
		});

		expect(layout).not.toBeNull();
		expect(measured.some((sample) => sample === "HELLO")).toBe(true);
		expect(layout?.editTarget.text).toBe("hello world");
	});
});

describe("buildActiveCaptionLayout", () => {
	const cues: CaptionCue[] = [
		{
			id: "a",
			startMs: 0,
			endMs: 2_000,
			text: "Hello Framelo",
			words: [
				{ text: "Hello", startMs: 0, endMs: 1_000 },
				{ text: "Framelo", startMs: 1_000, endMs: 2_000, leadingSpace: true },
			],
		},
	];

	it("returns null when captions are disabled even if cues cover the timestamp", () => {
		const layout = buildActiveCaptionLayout({
			cues,
			timeMs: 500,
			settings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: false },
			maxWidthPx: 600,
			measureText: (text) => text.length * 10,
		});

		expect(layout).toBeNull();
	});

	it("builds the active layout when captions are enabled", () => {
		const layout = buildActiveCaptionLayout({
			cues,
			timeMs: 500,
			settings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true },
			maxWidthPx: 600,
			measureText: (text) => text.length * 10,
		});

		expect(layout?.cue.id).toBe("a");
		expect(layout?.visibleLines.flatMap((line) => line.words.map((word) => word.text))).toEqual(
			["Hello", "Framelo"],
		);
	});

	it("shows the page that holds the active word exactly at a cue boundary", () => {
		const twoCues: CaptionCue[] = [
			cues[0],
			{
				id: "b",
				startMs: 2_000,
				endMs: 3_000,
				text: "next one",
				words: [
					{ text: "next", startMs: 2_000, endMs: 2_500 },
					{ text: "one", startMs: 2_500, endMs: 3_000, leadingSpace: true },
				],
			},
		];
		const layoutAt = (timeMs: number) =>
			buildActiveCaptionLayout({
				cues: twoCues,
				timeMs,
				settings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true },
				maxWidthPx: 600,
				measureText: (text) => text.length * 10,
			});
		const visibleWords = (timeMs: number) =>
			layoutAt(timeMs)?.visibleLines.flatMap((line) => line.words.map((word) => word.text));

		expect(visibleWords(2_000)).toEqual(["next", "one"]);
		expect(layoutAt(2_000)?.editTarget.text).toBe("next one");
		expect(visibleWords(3_000)).toEqual(["next", "one"]);
	});
});
