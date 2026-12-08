// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/web/lib/edit-transcript.ts
// (getCutPadding, planFillerCuts and the MAX_CUT_PADDING_MS / MIN_PLAYABLE_DURATION_MS
// constants; the filler tokens live in fillerWords.ts). Cap has no silence removal; the
// silence cuts reuse its padding rule on silences detected by ffmpeg (see
// electron/ipc/captions/recordingSilences.ts). Times are source milliseconds, cuts go through
// B5's cutSourceRanges, so they follow speed, trims, reordered and repeated clips.

import { getSourceTrackIdFromPath } from "@/lib/exporter/audioProcessorShared";
import { getLocalFilePathFromResource } from "@/lib/exporter/mediaResource";
import { resolveSourceTrackRoutingPolicy } from "@/lib/exporter/sourceTrackRoutingPolicy";
import type { SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";
import type { ClipRegion } from "@/lib/scene/model/clips";
import {
	cutSourceRanges,
	mapSourceRangesToTimeline,
	mapSourceRangeToTimeline,
	mergeSourceRanges,
	type SourceRange,
} from "../clips/clipCut";
import { type FillerLanguage, isFillerWord } from "./fillerWords";
import type { SilenceRemovalOptions } from "./silenceRemovalOptions";
import {
	deleteTranscriptWords,
	type FlatWord,
	flattenTranscriptWords,
	type TranscriptEditState,
} from "./transcriptEdits";

export { isFillerWord } from "./fillerWords";
export {
	DEFAULT_SILENCE_REMOVAL_OPTIONS,
	SILENCE_LENGTH_OPTIONS_MS,
	type SilenceRemovalOptions,
} from "./silenceRemovalOptions";

/** Cap: at most this much (ms) of the gap is kept on each side of a cut. */
export const MAX_CUT_PADDING_MS = 80;
/** Cap: an edit must leave at least this much (ms) to play. */
export const MIN_PLAYABLE_DURATION_MS = 50;
/** Matches clipCut's minimum: Cap skips cuts of 0.001 s or less. */
const MIN_CUT_MS = 1;

interface TimedText {
	text: string;
	startMs: number;
	endMs: number;
}

function getCutPadding(gapMs: number) {
	return Math.max(0, Math.min(MAX_CUT_PADDING_MS, Math.floor(gapMs / 2)));
}

interface FillerWordCut<W extends TimedText = TimedText> extends SourceRange {
	word: W;
}

export interface FillerCutPlan<W extends TimedText = TimedText> {
	/** Merged cut ranges. */
	ranges: SourceRange[];
	/** One padded cut per filler word that is safe to cut, before merging. */
	cuts: FillerWordCut<W>[];
	fillerCount: number;
	/** Fillers overlapping other speech, left in place. */
	skippedCount: number;
}

/** Cuts in time order as ranges, touching or overlapping ones merged. */
function mergeTouchingCuts(cuts: readonly SourceRange[]): SourceRange[] {
	const ranges: SourceRange[] = [];
	for (const cut of cuts) {
		const previous = ranges.at(-1);
		if (previous && cut.startMs <= previous.endMs) {
			previous.endMs = Math.max(previous.endMs, cut.endMs);
		} else {
			ranges.push({ startMs: cut.startMs, endMs: cut.endMs });
		}
	}
	return ranges;
}

/**
 * Cap `planFillerCuts`: every filler word (of the transcript's `language`, see fillerWords.ts)
 * not overlapping other speech is cut, padded by up to 80 ms (half the gap) on each side;
 * touching cuts merge. Nothing is cut when the result would leave less than 50 ms.
 */
export function planFillerCuts<W extends TimedText>(
	words: readonly W[],
	durationMs: number,
	language: FillerLanguage | null = "en",
): FillerCutPlan<W> {
	const cuts: FillerWordCut<W>[] = [];
	let skippedCount = 0;
	let previousMaxEnd = 0;

	for (let index = 0; index < words.length; index++) {
		const word = words[index];
		if (!word) continue;

		if (isFillerWord(word.text, language)) {
			const nextWord = words[index + 1];
			const overlappingSpeech =
				previousMaxEnd > word.startMs ||
				(nextWord !== undefined && nextWord.startMs < word.endMs);

			if (overlappingSpeech) {
				skippedCount++;
			} else {
				const startPadding = getCutPadding(word.startMs - previousMaxEnd);
				const endPadding = getCutPadding((nextWord?.startMs ?? durationMs) - word.endMs);
				cuts.push({
					startMs: Math.max(0, word.startMs - startPadding),
					endMs: Math.min(durationMs, word.endMs + endPadding),
					word,
				});
			}
		}

		previousMaxEnd = Math.max(previousMaxEnd, word.endMs);
	}

	const ranges = mergeTouchingCuts(cuts);
	const totalDeletedMs = ranges.reduce((total, range) => total + range.endMs - range.startMs, 0);
	if (durationMs - totalDeletedMs < MIN_PLAYABLE_DURATION_MS) {
		return {
			ranges: [],
			cuts: [],
			fillerCount: cuts.length + skippedCount,
			skippedCount: cuts.length + skippedCount,
		};
	}

	return { ranges, cuts, fillerCount: cuts.length + skippedCount, skippedCount };
}

/**
 * Cuts for detected silences of at least `minSilenceMs`. Like Cap's word cuts, up to 80 ms
 * (half the pause) stays on each side that touches sound; a silence at the very start or end
 * of the recording is cut to the edge.
 */
export function planSilenceCuts(
	silences: readonly SourceRange[],
	options: { minSilenceMs: number; durationMs: number },
): SourceRange[] {
	const durationMs =
		Number.isFinite(options.durationMs) && options.durationMs > 0
			? options.durationMs
			: Number.POSITIVE_INFINITY;
	const cuts: SourceRange[] = [];
	for (const silence of mergeSourceRanges(
		silences.map((silence) => ({
			startMs: Math.max(0, silence.startMs),
			endMs: Math.min(durationMs, silence.endMs),
		})),
	)) {
		const lengthMs = silence.endMs - silence.startMs;
		if (!Number.isFinite(lengthMs) || lengthMs < options.minSilenceMs) continue;
		const padding = getCutPadding(lengthMs);
		const startMs = silence.startMs <= 0 ? 0 : silence.startMs + padding;
		const endMs = silence.endMs >= durationMs ? durationMs : silence.endMs - padding;
		if (endMs - startMs > MIN_CUT_MS) cuts.push({ startMs, endMs });
	}
	return cuts;
}

export interface SilenceRemovalPlan {
	/** Every cut, merged. */
	ranges: SourceRange[];
	silenceCuts: SourceRange[];
	fillerCuts: FillerWordCut<FlatWord>[];
	/** Filler words left in place because they overlap other speech. */
	skippedFillers: number;
}

export function planSilenceRemoval(input: {
	/** Detected silences (source ms); null before detection finished or without audio. */
	silences: readonly SourceRange[] | null;
	/** Timed transcript words (source ms). */
	words: readonly FlatWord[];
	/** Source length (ms). */
	durationMs: number;
	options: SilenceRemovalOptions;
	/**
	 * The transcript's language (picks the filler list, English when left out); null when
	 * unknown: only the fallback sounds are cut.
	 */
	language?: FillerLanguage | null;
}): SilenceRemovalPlan {
	const { options } = input;
	const silenceCuts =
		options.removeSilences && input.silences
			? planSilenceCuts(input.silences, {
					minSilenceMs: options.minSilenceMs,
					durationMs: input.durationMs,
				})
			: [];
	const fillers = options.removeFillers
		? planFillerCuts(input.words, input.durationMs, input.language)
		: { cuts: [], skippedCount: 0 };
	return {
		ranges: mergeSourceRanges([...silenceCuts, ...fillers.cuts]),
		silenceCuts,
		fillerCuts: fillers.cuts,
		skippedFillers: fillers.skippedCount,
	};
}

export interface SilenceRemovalPreview {
	/** Separate cuts on the timeline (merged ranges, per clip). */
	cutCount: number;
	/** Timeline time the cuts remove (ms). */
	savedMs: number;
	/** Pauses and filler words that are still on the timeline and would be cut. */
	silenceCount: number;
	fillerCount: number;
	/** The cuts would leave less than 50 ms of video, so applying them is refused. */
	leavesNoVideo: boolean;
}

/** What applying the plan to the current clips would do, without doing it. */
export function previewSilenceRemoval(
	plan: SilenceRemovalPlan,
	clips: readonly ClipRegion[],
): SilenceRemovalPreview {
	const mapped = mapSourceRangesToTimeline(plan.ranges, clips).filter(
		(range) => range.endMs - range.startMs > MIN_CUT_MS,
	);
	const onTimeline = (range: SourceRange) =>
		mapSourceRangeToTimeline(range, clips).some(
			(mappedRange) => mappedRange.endMs - mappedRange.startMs > MIN_CUT_MS,
		);
	const savedMs = mapped.reduce((total, range) => total + range.endMs - range.startMs, 0);
	const timelineMs = Math.max(0, ...clips.map((clip) => clip.endMs));
	return {
		cutCount: mapped.length,
		savedMs,
		silenceCount: plan.silenceCuts.filter(onTimeline).length,
		fillerCount: plan.fillerCuts.filter(onTimeline).length,
		leavesNoVideo: mapped.length > 0 && timelineMs - savedMs < MIN_PLAYABLE_DURATION_MS,
	};
}

export type SilenceRemovalResult<T extends TranscriptEditState> =
	| { status: "unchanged" }
	/** The cuts would leave less than 50 ms of video; nothing was changed. */
	| { status: "empty-timeline" }
	| {
			status: "cut";
			state: T;
			removedMs: number;
			cutCount: number;
			/** Clip id created by a split -> the clip it was split from. */
			clipOrigins: Record<string, string>;
			/** Cues that lost all their words and were removed. */
			removedCueIds: string[];
	  };

/**
 * Cut the planned ranges out of the edit in one state. Transcript words lying wholly inside a
 * cut (the filler words, and words heard inside a detected silence) also leave the captions,
 * as a transcript video cut does, so the captions never show words that are no longer heard.
 */
export function applySilenceRemoval<T extends TranscriptEditState>(
	project: T,
	plan: SilenceRemovalPlan,
	options: { createId: () => string },
): SilenceRemovalResult<T> {
	const cut = cutSourceRanges(project, plan.ranges, options);
	if (cut.status !== "cut") return cut;
	const remainingMs = Math.max(0, ...cut.state.clipRegions.map((clip) => clip.endMs));
	if (remainingMs < MIN_PLAYABLE_DURATION_MS) return { status: "empty-timeline" };

	const cutWords = flattenTranscriptWords(project.autoCaptions).filter((word) =>
		cut.cutRanges.some(
			(range) => word.startMs >= range.sourceStartMs && word.endMs <= range.sourceEndMs,
		),
	);
	let state = cut.state;
	let removedCueIds: string[] = [];
	if (cutWords.length > 0) {
		const captions = deleteTranscriptWords(state, cutWords, "captions", options);
		if (captions.status === "deleted") {
			state = captions.state;
			removedCueIds = captions.removedCueIds;
		}
	}
	return {
		status: "cut",
		state,
		removedMs: cut.removedMs,
		cutCount: cut.cutRanges.length,
		clipOrigins: cut.clipOrigins,
		removedCueIds,
	};
}

export interface SilenceAudioSource {
	path: string;
	startDelayMs: number;
}

/**
 * The recording's audible sources, as playback and export route them: the dedicated
 * microphone/system sidecars (with their start delays), plus the recording's own track
 * when export mixes it in. Tracks turned down to 0 in the Audio tab are left out.
 */
export function resolveSilenceAudioSources(input: {
	videoResource: string | null;
	fallbackPaths: readonly string[];
	startDelayMsByPath: Record<string, number>;
	trackSettings?: SourceAudioTrackSettings;
}): SilenceAudioSource[] {
	const videoPath = input.videoResource
		? (getLocalFilePathFromResource(input.videoResource) ?? null)
		: null;
	if (!videoPath) return [];
	const policy = resolveSourceTrackRoutingPolicy(videoPath, [...input.fallbackPaths]);
	const sources: SilenceAudioSource[] = policy.playbackPaths.map((path) => {
		const delay = input.startDelayMsByPath[path];
		return { path, startDelayMs: Number.isFinite(delay) && delay > 0 ? delay : 0 };
	});
	if (policy.includeEmbeddedInExport || sources.length === 0) {
		sources.unshift({ path: videoPath, startDelayMs: 0 });
	}
	return sources.filter(
		(source) => input.trackSettings?.[getSourceTrackIdFromPath(source.path)]?.volume !== 0,
	);
}
