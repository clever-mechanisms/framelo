import type {
	AutoCaptionAnimation,
	AutoCaptionSettings,
	CaptionCue,
} from "@/lib/scene/model/captions";
import { clamp } from "@/lib/valueNormalization";
import type { CaptionEditTarget } from "./captionEditing";
import type { CaptionLineLayout, CaptionWordLayout, CaptionWordState } from "./captionLayoutTypes";
import { buildCaptionLines } from "./captionLineBreaking";
import { buildCaptionPages, getVisibleCaptionPageIndex } from "./captionPages";
import { type FlatCaptionWord, flattenCaptionWords } from "./captionWords";

export type { CaptionLineLayout, CaptionWordLayout, CaptionWordState };

interface ActiveCaptionLayout {
	cue: CaptionCue;
	blockKey: string;
	visibleLines: CaptionLineLayout[];
	hasWordTimings: boolean;
	activeWordIndex: number;
	activeWordProgress: number;
	editTarget: CaptionEditTarget;
	visiblePageIndex: number;
	opacity: number;
	translateY: number;
	scale: number;
}

const CAPTION_ENTER_MS = 180;
// Keep the exit symmetric with the entrance so captions fade out with the
// same opacity/translateY/scale curve and duration they faded in with.
const CAPTION_EXIT_MS = CAPTION_ENTER_MS;
const CAPTION_BLOCK_GAP_BREAK_MS = 500;

function getActiveCaptionCue(cues: CaptionCue[], timeMs: number) {
	for (const cue of cues) {
		if (timeMs >= cue.startMs && timeMs <= cue.endMs) {
			return cue;
		}
	}

	return null;
}

function isWithinCaptionCoverage(cues: CaptionCue[], timeMs: number) {
	const sorted = [...cues].sort((left, right) => left.startMs - right.startMs);
	for (let index = 0; index < sorted.length; index += 1) {
		const cue = sorted[index];
		if (timeMs < cue.startMs) {
			return false;
		}
		const next = sorted[index + 1];
		const bridgesGap =
			next !== undefined && next.startMs - cue.endMs < CAPTION_BLOCK_GAP_BREAK_MS;
		const effectiveEndMs = bridgesGap ? Math.max(cue.endMs, next.startMs) : cue.endMs;
		if (timeMs <= effectiveEndMs) {
			return true;
		}
	}

	return false;
}

function getCaptionAnimationState(
	animationStyle: AutoCaptionAnimation,
	enterProgress: number,
	exitProgress: number,
) {
	const visibility = Math.min(enterProgress, exitProgress);

	switch (animationStyle) {
		case "none":
			return {
				opacity: 1,
				translateY: 0,
				scale: 1,
			};
		case "fade":
			return {
				opacity: 0.3 + visibility * 0.7,
				translateY: 0,
				scale: 1,
			};
		case "rise":
			return {
				opacity: 0.25 + visibility * 0.75,
				translateY: (1 - visibility) * 18,
				scale: 0.985 + visibility * 0.015,
			};
		case "pop":
		default:
			return {
				opacity: 0.35 + visibility * 0.65,
				translateY: (1 - visibility) * 8,
				scale: 0.94 + visibility * 0.06,
			};
	}
}

function captionWordState(index: number, activeWordIndex: number): CaptionWordLayout["state"] {
	if (index < activeWordIndex) return "spoken";
	if (index === activeWordIndex) return "active";
	return "upcoming";
}

function getVisibleCaptionText(lines: CaptionLineLayout[]) {
	return lines
		.map((line) =>
			line.words
				.map((word, index) => `${index > 0 && word.leadingSpace ? " " : ""}${word.text}`)
				.join("")
				.trim(),
		)
		.filter(Boolean)
		.join(" ");
}

/** Index of the word being spoken at `timeMs`, else the last word started before it. */
function findActiveWordIndex(sourceWords: FlatCaptionWord[], timeMs: number) {
	const spokenIndex = sourceWords.findIndex(
		(word) => timeMs >= word.startMs && timeMs < word.endMs,
	);
	if (spokenIndex >= 0) {
		return spokenIndex;
	}
	const nextIndex = sourceWords.findIndex((word) => timeMs < word.startMs);
	return nextIndex < 0 ? sourceWords.length - 1 : clamp(nextIndex - 1, 0, sourceWords.length - 1);
}

/** The cue under the playhead, else the cue the visible page starts in, else the first cue. */
function findVisibleCaptionCue(
	cues: CaptionCue[],
	timeMs: number,
	sourceWords: FlatCaptionWord[],
	visibleLines: CaptionLineLayout[],
) {
	const pageStartWordIndex = visibleLines[0]?.startWordIndex ?? 0;
	const pageCueId = sourceWords[pageStartWordIndex]?.cueId ?? sourceWords[0].cueId;
	return (
		getActiveCaptionCue(cues, timeMs) ??
		cues.find((candidate) => candidate.id === pageCueId) ??
		cues[0]
	);
}

/** Enter/exit animation of the visible caption block at `timeMs`. */
function getCaptionBlockAnimation(
	cues: CaptionCue[],
	animationStyle: AutoCaptionAnimation,
	timeMs: number,
	animationStartMs: number,
	animationEndMs: number,
	visibleWords: CaptionWordLayout[],
) {
	// `animationEndMs` is stretched to the next page's start (see buildCaptionPages)
	// so consecutive pages stay on screen with no gap. That's right for continuous
	// speech, but pages are built from every cue flattened together — so when a
	// caption component (cue) is the last before a pause, its stitched end points
	// across the silence into the next cue. exitProgress would then stay pinned at
	// 1 and the caption would vanish with no fade. Anchor the exit to the real end
	// of the visible words instead, and only when nothing follows within the
	// gap-break window (otherwise keep the stitched end so continuous page swaps
	// don't flicker).
	const visibleContentEndMs = visibleWords.reduce(
		(latest, word) => Math.max(latest, word.endMs),
		animationStartMs,
	);
	const willDisappear =
		animationStyle !== "none" && !isWithinCaptionCoverage(cues, visibleContentEndMs + 1);
	const exitAnchorMs = willDisappear ? visibleContentEndMs : animationEndMs;
	const enterProgress = clamp((timeMs - animationStartMs) / CAPTION_ENTER_MS, 0, 1);
	const exitProgress = clamp((exitAnchorMs - timeMs) / CAPTION_EXIT_MS, 0, 1);
	const animation = getCaptionAnimationState(animationStyle, enterProgress, exitProgress);
	// On a real disappearance the per-style opacity only eases to its readability
	// floor (~0.3) before the element unmounts, which reads as a snap. Fade fully
	// to 0 across the exit window so the caption leaves smoothly.
	if (willDisappear) {
		animation.opacity *= exitProgress;
	}
	return animation;
}

function buildCaptionEditTarget(
	visibleLines: CaptionLineLayout[],
	visibleWords: CaptionWordLayout[],
	startMs: number,
	endMs: number,
): CaptionEditTarget {
	return {
		id: `${Math.round(startMs)}-${Math.round(endMs)}:${visibleWords
			.map((word) => `${word.cueId}:${word.cueWordIndex}`)
			.join("|")}`,
		startMs,
		endMs,
		text: getVisibleCaptionText(visibleLines),
		words: visibleWords.map((word) => ({
			cueId: word.cueId,
			cueWordIndex: word.cueWordIndex,
			startMs: word.startMs,
			endMs: word.endMs,
			text: word.text,
			leadingSpace: word.leadingSpace,
		})),
	};
}

export function buildActiveCaptionLayout(options: {
	cues: CaptionCue[];
	timeMs: number;
	settings: AutoCaptionSettings;
	maxWidthPx: number;
	measureText: (text: string) => number;
}) {
	if (!options.settings.enabled) {
		return null;
	}

	const sourceWords = flattenCaptionWords(options.cues);
	const lastSourceWord = sourceWords.at(-1);
	if (lastSourceWord === undefined) {
		return null;
	}

	if (!isWithinCaptionCoverage(options.cues, options.timeMs)) {
		return null;
	}

	const activeWordIndex = findActiveWordIndex(sourceWords, options.timeMs);
	const maxRows = clamp(Math.round(options.settings.maxRows || 1), 1, 4);

	const words: CaptionWordLayout[] = sourceWords.map((word, index) => {
		return {
			cueId: word.cueId,
			cueWordIndex: word.cueWordIndex,
			text: word.text,
			index,
			forcedBreakBefore: word.forcedBreakBefore,
			leadingSpace: word.leadingSpace,
			startMs: word.startMs,
			endMs: word.endMs,
			hasRealTiming: word.hasRealTiming,
			state: captionWordState(index, activeWordIndex),
		};
	});

	const measureText = options.settings.uppercase
		? (text: string) => options.measureText(text.toUpperCase())
		: options.measureText;

	const lines = buildCaptionLines({
		words,
		maxWidthPx: options.maxWidthPx,
		measureText,
	});

	const pages = buildCaptionPages({
		lines,
		words,
		maxRows,
		hasWordTimings: true,
		cue: {
			id: sourceWords[0].cueId,
			startMs: sourceWords[0].startMs,
			endMs: lastSourceWord.endMs,
			text: "",
		},
	});
	const visiblePageIndex = getVisibleCaptionPageIndex(pages, options.timeMs);
	if (visiblePageIndex < 0) {
		return null;
	}
	const visiblePage = pages[visiblePageIndex] ?? null;
	const visibleLines = visiblePage?.lines ?? lines.slice(0, maxRows);
	const activeWord = activeWordIndex >= 0 ? words[activeWordIndex] : null;
	const activeWordProgress = activeWord
		? clamp(
				(options.timeMs - activeWord.startMs) /
					Math.max(1, activeWord.endMs - activeWord.startMs),
				0,
				1,
			)
		: 0;
	const animationStartMs = visiblePage?.startMs ?? sourceWords[0].startMs;
	const animationEndMs = visiblePage?.endMs ?? lastSourceWord.endMs;
	const visibleWords = visibleLines.flatMap((line) => line.words);
	const visibleHasWordTimings = visibleWords.every((word) => word.hasRealTiming);
	const activeCue = findVisibleCaptionCue(
		options.cues,
		options.timeMs,
		sourceWords,
		visibleLines,
	);
	const animation = getCaptionBlockAnimation(
		options.cues,
		options.settings.animationStyle,
		options.timeMs,
		animationStartMs,
		animationEndMs,
		visibleWords,
	);

	return {
		cue: activeCue,
		blockKey: `${Math.round(animationStartMs)}-${Math.round(animationEndMs)}`,
		visibleLines,
		hasWordTimings: visibleHasWordTimings,
		activeWordIndex,
		activeWordProgress,
		editTarget: buildCaptionEditTarget(
			visibleLines,
			visibleWords,
			animationStartMs,
			animationEndMs,
		),
		visiblePageIndex,
		opacity: animation.opacity,
		translateY: animation.translateY,
		scale: animation.scale,
	} satisfies ActiveCaptionLayout;
}
