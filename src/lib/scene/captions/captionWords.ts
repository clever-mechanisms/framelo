import type { CaptionCue, CaptionCueWord } from "@/lib/scene/model/captions";
import { clamp } from "@/lib/valueNormalization";

type CaptionSourceWord = {
	cueId: string;
	cueWordIndex: number;
	text: string;
	forcedBreakBefore: boolean;
	leadingSpace?: boolean;
	startMs?: number;
	endMs?: number;
};

interface TimedWordSpan {
	startMs: number;
	endMs: number;
}

const MIN_SMOOTHED_WORD_MS = 45;
const MIN_CLUSTER_SPAN_MS = 100;
const MIN_CLUSTER_COVERAGE_RATIO = 0.25;

function splitCaptionWordsFromText(text: string) {
	const sourceLines = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const words: CaptionSourceWord[] = [];

	sourceLines.forEach((line, lineIndex) => {
		line.split(/\s+/)
			.filter(Boolean)
			.forEach((word, wordIndex) => {
				words.push({
					cueId: "",
					cueWordIndex: words.length,
					text: word,
					forcedBreakBefore: lineIndex > 0 && wordIndex === 0,
				});
			});
	});

	return words;
}

function splitCaptionWords(cue: CaptionCue) {
	if (Array.isArray(cue.words) && cue.words.length > 0) {
		const words = cue.words
			.filter((word): word is CaptionCueWord =>
				Boolean(word && typeof word.text === "string"),
			)
			.map((word, cueWordIndex) => ({
				cueId: cue.id,
				cueWordIndex,
				text: word.text.trim(),
				forcedBreakBefore: false,
				leadingSpace: Boolean(word.leadingSpace),
				startMs: word.startMs,
				endMs: word.endMs,
			}))
			.filter((word) => word.text.length > 0);

		if (words.length > 0) {
			return words;
		}
	}

	return splitCaptionWordsFromText(cue.text).map((word) => ({
		...word,
		cueId: cue.id,
	}));
}

function getWordCharacterWeight(text: string): number {
	const letters = text.replace(/[^\p{L}\p{N}]/gu, "").length;
	return Math.max(1, letters || text.length);
}

/** Character-weighted fallback spans partitioning `[cueStartMs, cueEndMs]` monotonically. */
function interpolateCharacterWeightedSpans(
	words: CaptionSourceWord[],
	cueStartMs: number,
	cueEndMs: number,
): TimedWordSpan[] {
	const cueDuration = Math.max(1, cueEndMs - cueStartMs);
	const weights = words.map((word) => getWordCharacterWeight(word.text));
	const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
	const spans: TimedWordSpan[] = [];
	let accumulated = 0;

	for (let index = 0; index < words.length; index += 1) {
		const startMs =
			index === 0 ? cueStartMs : cueStartMs + (cueDuration * accumulated) / totalWeight;
		accumulated += weights[index];
		const endMs =
			index === words.length - 1
				? cueEndMs
				: cueStartMs + (cueDuration * accumulated) / totalWeight;
		spans.push({
			startMs,
			endMs: Math.max(startMs + 0.001, endMs),
		});
	}

	return spans;
}

function hasUsableRealTimings(
	words: CaptionSourceWord[],
	cueStartMs: number,
	cueEndMs: number,
): boolean {
	if (!words.every((word) => isFiniteNumber(word.startMs) && isFiniteNumber(word.endMs))) {
		return false;
	}
	if (words.length <= 1) {
		return (words[0]?.endMs ?? 0) > (words[0]?.startMs ?? 0);
	}

	let earliest = Number.POSITIVE_INFINITY;
	let latest = Number.NEGATIVE_INFINITY;
	for (const word of words) {
		const start = clamp(word.startMs!, cueStartMs, cueEndMs);
		const end = clamp(word.endMs!, cueStartMs, cueEndMs);
		earliest = Math.min(earliest, start, end);
		latest = Math.max(latest, start, end);
	}
	const cueDuration = Math.max(1, cueEndMs - cueStartMs);
	const minRequiredSpan = Math.min(cueDuration * MIN_CLUSTER_COVERAGE_RATIO, MIN_CLUSTER_SPAN_MS);
	return latest - earliest >= minRequiredSpan;
}

/**
 * Whisper word timings made monotonic and non-overlapping, covering `[cueStartMs, cueEndMs]`
 * without gaps.
 */
export function smoothCueWordTimings(
	words: Pick<CaptionSourceWord, "text" | "startMs" | "endMs">[],
	cueStartMs: number,
	cueEndMs: number,
): { spans: TimedWordSpan[]; hasRealTiming: boolean } {
	const normalizedEndMs = Math.max(cueStartMs + 1, cueEndMs);
	if (words.length === 0) {
		return { spans: [], hasRealTiming: false };
	}

	const sourceWords = words as CaptionSourceWord[];
	if (!hasUsableRealTimings(sourceWords, cueStartMs, normalizedEndMs)) {
		return {
			spans: interpolateCharacterWeightedSpans(sourceWords, cueStartMs, normalizedEndMs),
			hasRealTiming: false,
		};
	}

	const count = sourceWords.length;
	if (count === 1) {
		return {
			spans: [{ startMs: cueStartMs, endMs: normalizedEndMs }],
			hasRealTiming: true,
		};
	}

	const cueDuration = normalizedEndMs - cueStartMs;
	const minWordMs = Math.min(MIN_SMOOTHED_WORD_MS, cueDuration / (count * 1.5));
	const starts = new Array<number>(count);
	starts[0] = cueStartMs;

	for (let index = 1; index < count; index += 1) {
		const rawStart = clamp(sourceWords[index].startMs!, cueStartMs, normalizedEndMs);
		starts[index] = Math.max(rawStart, starts[index - 1] + minWordMs);
	}

	for (let index = count - 1; index >= 1; index -= 1) {
		const maxStart = normalizedEndMs - (count - index) * minWordMs;
		if (starts[index] > maxStart) {
			starts[index] = maxStart;
		}
		if (index > 1 && starts[index - 1] > starts[index] - minWordMs) {
			starts[index - 1] = starts[index] - minWordMs;
		}
	}

	const spans: TimedWordSpan[] = starts.map((startMs, index) => ({
		startMs,
		endMs: index === count - 1 ? normalizedEndMs : starts[index + 1],
	}));

	return { spans, hasRealTiming: true };
}

/** A caption word on the flattened timeline, with smoothed real or character-weighted timing. */
export interface FlatCaptionWord {
	cueId: string;
	cueWordIndex: number;
	text: string;
	forcedBreakBefore: boolean;
	leadingSpace: boolean;
	startMs: number;
	endMs: number;
	hasRealTiming: boolean;
}

export function flattenCaptionWords(cues: CaptionCue[]) {
	const flattened: FlatCaptionWord[] = [];

	cues.forEach((cue, cueIndex) => {
		const sourceWords = splitCaptionWords(cue);
		if (sourceWords.length === 0) {
			return;
		}

		const { spans, hasRealTiming } = smoothCueWordTimings(sourceWords, cue.startMs, cue.endMs);
		const previousCue = cueIndex > 0 ? cues[cueIndex - 1] : null;
		// Each cue is its own phrase, so always start a new line/page at a cue boundary.
		// Otherwise back-to-back phrases (a small gap) get re-packed together by width and
		// their boundary disappears on screen — we want one phrase shown at a time.
		const shouldForceCueBreak = previousCue !== null;

		sourceWords.forEach((word, wordIndex) => {
			const span = spans[wordIndex];
			const startsMergedCue =
				wordIndex === 0 && !word.forcedBreakBefore && !shouldForceCueBreak;
			const leadingSpace =
				wordIndex === 0
					? flattened.length > 0 && startsMergedCue
					: (word.leadingSpace ?? true);

			flattened.push({
				cueId: cue.id,
				cueWordIndex: word.cueWordIndex,
				text: word.text,
				forcedBreakBefore:
					word.forcedBreakBefore || (wordIndex === 0 && shouldForceCueBreak),
				leadingSpace,
				startMs: span.startMs,
				endMs: span.endMs,
				hasRealTiming,
			});
		});
	});

	return flattened;
}

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}
