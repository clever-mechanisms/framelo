// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/transcript-edits.ts
// (FlatWord, deleteTranscriptWords, transcriptKeyAction) and apps/desktop/src/routes/editor/TranscriptPage.tsx
// (allWords). Framelo keeps caption cues in source time (ms), so a video cut removes the
// word's source span from the clips (see clipCut.ts) and captions follow through
// projectCaptionCues. Cap's clip transitions do not exist in Framelo, so its "transition"
// refusal has no counterpart.

import { captionWordsToText } from "@/lib/scene/captions/captionEditing";
import type { CaptionCue, CaptionCueWord } from "@/lib/scene/model/captions";
import { type ClipCutState, cutSourceRanges, type SourceRange } from "../clips/clipCut";

/** One transcript word, flattened out of its cue (source time, ms). */
export interface FlatWord {
	text: string;
	startMs: number;
	endMs: number;
	cueId: string;
	/** Index into the cue's stored `words`. */
	wordIndex: number;
}

export type TranscriptDeleteMode = "captions" | "video";

export interface TranscriptEditState extends ClipCutState {
	autoCaptions: CaptionCue[];
}

export type TranscriptDeleteResult<T extends TranscriptEditState> =
	| { status: "empty" }
	/** Cutting the words would leave no footage; nothing changed. */
	| { status: "empty-timeline" }
	| {
			status: "deleted";
			state: T;
			/** Timeline time removed by a video cut (0 for a captions-only delete). */
			removedMs: number;
			/** Clip id created by a split -> the clip it was split from. */
			clipOrigins: Record<string, string>;
			/** Cues that lost all their words and were removed. */
			removedCueIds: string[];
	  };

function hasWordTiming(word: CaptionCueWord | undefined): word is CaptionCueWord {
	return (
		Boolean(word) &&
		typeof word?.text === "string" &&
		Number.isFinite(word.startMs) &&
		Number.isFinite(word.endMs) &&
		word.endMs >= word.startMs
	);
}

/** Cues whose words all carry timing; a cue without them cannot be edited word by word. */
function hasTimedWords(cue: CaptionCue): boolean {
	return Array.isArray(cue.words) && cue.words.length > 0 && cue.words.every(hasWordTiming);
}

/** Every timed word of the transcript in playback order (Cap `allWords`). */
export function flattenTranscriptWords(cues: readonly CaptionCue[]): FlatWord[] {
	const ordered = [...cues].sort(
		(left, right) => left.startMs - right.startMs || left.endMs - right.endMs,
	);
	const words: FlatWord[] = [];
	for (const cue of ordered) {
		if (!hasTimedWords(cue)) continue;
		cue.words?.forEach((word, wordIndex) => {
			if (word.text.trim().length === 0) return;
			words.push({
				text: word.text.trim(),
				startMs: word.startMs,
				endMs: word.endMs,
				cueId: cue.id,
				wordIndex,
			});
		});
	}
	return words;
}

/** The transcript editor is offered only when the captions carry word timing. */
export function hasTimedTranscript(cues: readonly CaptionCue[]): boolean {
	return cues.some(hasTimedWords);
}

/** Index of the word playing at `sourceTimeMs`, or -1 between words. */
export function findActiveWordIndex(words: readonly FlatWord[], sourceTimeMs: number): number {
	let low = 0;
	let high = words.length - 1;
	let candidate = -1;
	while (low <= high) {
		const mid = (low + high) >> 1;
		if (words[mid].startMs <= sourceTimeMs) {
			candidate = mid;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	return candidate >= 0 && sourceTimeMs < words[candidate].endMs ? candidate : -1;
}

/** Remove words from their cues; a cue left without words is removed (Cap `:99-117`). */
function deleteWordsFromCues(
	cues: CaptionCue[],
	words: readonly FlatWord[],
): { cues: CaptionCue[]; removedCueIds: string[]; changed: boolean } {
	const byCue = new Map<string, Set<number>>();
	for (const word of words) {
		const indices = byCue.get(word.cueId) ?? new Set<number>();
		indices.add(word.wordIndex);
		byCue.set(word.cueId, indices);
	}
	const removedCueIds: string[] = [];
	let changed = false;
	const next = cues.flatMap((cue) => {
		const indices = byCue.get(cue.id);
		if (!indices || !Array.isArray(cue.words)) return [cue];
		const kept = cue.words.filter((_, index) => !indices.has(index));
		if (kept.length === cue.words.length) return [cue];
		changed = true;
		if (kept.length === 0) {
			removedCueIds.push(cue.id);
			return [];
		}
		const keptWords = kept.map((word, index) => {
			if (index > 0) return word;
			const { leadingSpace: _leadingSpace, ...first } = word;
			return first;
		});
		const startMs = keptWords[0].startMs;
		const lastEndMs = keptWords.at(-1)?.endMs ?? startMs;
		return [
			{
				...cue,
				text: captionWordsToText(keptWords),
				startMs,
				endMs: Math.max(startMs + 1, lastEndMs),
				words: keptWords,
			},
		];
	});
	return { cues: next, removedCueIds, changed };
}

/**
 * Delete transcript words. `captions` removes them from the captions only; `video` also cuts
 * their source spans out of the clips (merged first, Cap `:36-48`), rippling the timeline
 * regions, and returns everything as one state so the edit is one history entry.
 */
export function deleteTranscriptWords<T extends TranscriptEditState>(
	project: T,
	wordsToDelete: readonly FlatWord[],
	mode: TranscriptDeleteMode,
	options: { createId: () => string },
): TranscriptDeleteResult<T> {
	if (wordsToDelete.length === 0) return { status: "empty" };

	let state: T = project;
	let removedMs = 0;
	let clipOrigins: Record<string, string> = {};
	if (mode === "video") {
		const ranges: SourceRange[] = wordsToDelete.map((word) => ({
			startMs: word.startMs,
			endMs: word.endMs,
		}));
		const cut = cutSourceRanges(project, ranges, options);
		if (cut.status === "empty-timeline") return cut;
		if (cut.status === "cut") {
			state = cut.state;
			removedMs = cut.removedMs;
			clipOrigins = cut.clipOrigins;
		}
	}

	const captions = deleteWordsFromCues(project.autoCaptions, wordsToDelete);
	if (!captions.changed && state === project) return { status: "empty" };
	return {
		status: "deleted",
		state: captions.changed ? { ...state, autoCaptions: captions.cues } : state,
		removedMs,
		clipOrigins,
		removedCueIds: captions.removedCueIds,
	};
}

export type TranscriptKeyAction = "delete" | "cut" | "previous" | "next";

/**
 * Keyboard actions on a word selection (Cap `transcriptKeyAction`): Backspace/Delete removes
 * the words from the captions, Shift+Backspace/Delete cuts them from the video, arrows move.
 * Cap's Enter-to-edit is left to the caption item panel.
 */
export function transcriptKeyAction(
	event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey">,
	selectedCount: number,
): TranscriptKeyAction | null {
	if (selectedCount === 0) return null;
	switch (event.key) {
		case "Backspace":
		case "Delete":
			return event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
				? "cut"
				: "delete";
		case "ArrowLeft":
			return "previous";
		case "ArrowRight":
			return "next";
		default:
			return null;
	}
}

/** Word indices from `anchor` to `index`, inclusive (shift-click range selection). */
export function selectWordRange(anchor: number, index: number): number[] {
	const start = Math.min(anchor, index);
	const end = Math.max(anchor, index);
	return Array.from({ length: end - start + 1 }, (_, offset) => start + offset);
}

/** The word an arrow key moves to: one past the edge of the whole selection (Cap). */
export function stepWordSelection(
	selected: Iterable<number>,
	direction: "previous" | "next",
	wordCount: number,
): number {
	const indices = [...selected];
	if (indices.length === 0 || wordCount <= 0) return 0;
	return direction === "previous"
		? Math.max(Math.min(...indices) - 1, 0)
		: Math.min(Math.max(...indices) + 1, wordCount - 1);
}
