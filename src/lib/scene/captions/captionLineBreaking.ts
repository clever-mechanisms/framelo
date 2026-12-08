import type { CaptionLineLayout, CaptionWordLayout } from "./captionLayoutTypes";

/**
 * How bad a line of `lineWidth` is: squared slack, plus a steep penalty for a line under 72%
 * full. The last line may be short, so its slack counts much less.
 */
function captionLinePenalty(lineWidth: number, maxWidthPx: number, isLastLine: boolean): number {
	const slack = Math.max(0, maxWidthPx - lineWidth);
	if (isLastLine) return slack * slack * 0.18;
	const fullness = maxWidthPx <= 0 ? 1 : lineWidth / maxWidthPx;
	const underfillPenalty = fullness < 0.72 ? (0.72 - fullness) * 26000 : 0;
	return slack * slack + underfillPenalty;
}

/** The line-breaking search's inputs and its per-start best cost and next break. */
interface CaptionLineBreaks {
	words: CaptionWordLayout[];
	maxWidthPx: number;
	/** Width of each word with the space before it (none before the first word). */
	segmentWidths: number[];
	/** Width of each word alone, as the first word of a line. */
	plainWordWidths: number[];
	bestCost: number[];
	nextBreak: number[];
}

/** Picks the cheapest line starting at `startIndex`, given the best layouts after it. */
function chooseLineFrom(startIndex: number, breaks: CaptionLineBreaks): void {
	const { words, maxWidthPx, segmentWidths, bestCost, nextBreak } = breaks;
	const wordCount = words.length;
	let lineWidth = breaks.plainWordWidths[startIndex];

	for (let endIndex = startIndex; endIndex < wordCount; endIndex += 1) {
		if (endIndex > startIndex) {
			if (words[endIndex].forcedBreakBefore) break;
			lineWidth += segmentWidths[endIndex];
			if (lineWidth > maxWidthPx) break;
		}

		const isLastLine = endIndex === wordCount - 1;
		const candidateCost =
			captionLinePenalty(lineWidth, maxWidthPx, isLastLine) + bestCost[endIndex + 1];

		if (candidateCost < bestCost[startIndex]) {
			bestCost[startIndex] = candidateCost;
			nextBreak[startIndex] = endIndex + 1;
		}
	}
}

/** Width of a line's words; its first word has no space before it. */
function captionLineWidth(
	lineWords: CaptionWordLayout[],
	measureText: (text: string) => number,
): number {
	let width = 0;
	for (let index = 0; index < lineWords.length; index += 1) {
		const word = lineWords[index];
		const space = index > 0 && word.leadingSpace ? " " : "";
		width += measureText(`${space}${word.text}`);
	}
	return width;
}

export function buildCaptionLines(options: {
	words: CaptionWordLayout[];
	maxWidthPx: number;
	measureText: (text: string) => number;
}) {
	const wordCount = options.words.length;
	const breaks: CaptionLineBreaks = {
		words: options.words,
		maxWidthPx: options.maxWidthPx,
		segmentWidths: options.words.map((word, index) => {
			if (index === 0) {
				return options.measureText(word.text);
			}

			return options.measureText(`${word.leadingSpace ? " " : ""}${word.text}`);
		}),
		plainWordWidths: options.words.map((word) => options.measureText(word.text)),
		bestCost: new Array<number>(wordCount + 1).fill(Number.POSITIVE_INFINITY),
		nextBreak: new Array<number>(wordCount).fill(wordCount),
	};

	breaks.bestCost[wordCount] = 0;

	for (let startIndex = wordCount - 1; startIndex >= 0; startIndex -= 1) {
		chooseLineFrom(startIndex, breaks);
	}

	const lines: CaptionLineLayout[] = [];
	let startIndex = 0;

	while (startIndex < wordCount) {
		const endIndexExclusive = Math.max(startIndex + 1, breaks.nextBreak[startIndex]);
		const lineWords = options.words.slice(startIndex, endIndexExclusive).map((word, index) => ({
			...word,
			leadingSpace: index === 0 ? false : word.leadingSpace,
		}));
		const width = captionLineWidth(lineWords, options.measureText);

		const firstWord = lineWords[0];
		const lastWord = lineWords.at(-1) ?? firstWord;
		lines.push({
			words: lineWords,
			width,
			startWordIndex: firstWord.index,
			endWordIndex: lastWord.index,
		});

		startIndex = endIndexExclusive;
	}

	return lines;
}
