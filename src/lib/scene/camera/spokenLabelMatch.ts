import type { VisionFrameAnalysis, VisionTextBlock } from "../../../../shared/ipc/contract/vision";
import type { ZoomFocus } from "../model/zoom";
import {
	hasLabelAction,
	labelSimilarity,
	normalizeSpeech,
	spokenLabelPhrases,
} from "./speechCadenceLexicon";
import type { SpeechClause } from "./speechClauses";

export function nearestVisionFrame(frames: readonly VisionFrameAnalysis[], timeMs: number) {
	let nearest: VisionFrameAnalysis | undefined;
	let distance = 4000;
	for (const frame of frames) {
		const delta = Math.abs(frame.timeMs - timeMs);
		if (!frame.error && delta <= distance) {
			distance = delta;
			nearest = frame;
		}
	}
	return nearest;
}

type Phrase = ReturnType<typeof spokenLabelPhrases>[number];
type Match = {
	block: VisionTextBlock;
	phrase: Phrase;
	frame: VisionFrameAnalysis;
	score: number;
	exact: boolean;
};

function scoreBlock(
	block: VisionTextBlock,
	phrases: Phrase[],
	frame: VisionFrameAnalysis,
	focus?: ZoomFocus,
) {
	const label = normalizeSpeech(block.text);
	if (!label || block.confidence < 0.35 || !block.rect.width || !block.rect.height) return;
	const { x, y, width, height } = block.rect;
	const distance = focus ? Math.hypot(focus.cx - x - width / 2, focus.cy - y - height / 2) : 0;
	let best: Match | undefined;
	for (const phrase of phrases) {
		const similarity = labelSimilarity(label, phrase.text);
		if (!similarity) continue;
		const specificity = phrase.text.split(" ").length * 0.025;
		const score = similarity + specificity + block.confidence * 0.04 - distance * 0.08;
		if (!best || score > best.score)
			best = { block, phrase, frame, score, exact: similarity === 1 };
	}
	return best;
}

// Each phrase sees the UI nearest to the moment the label was spoken. A long
// uninterrupted clause can span several different screens.
export function matchSpokenLabelsToVision(
	clause: SpeechClause,
	frames: readonly VisionFrameAnalysis[],
	used: Set<VisionFrameAnalysis>,
	focus?: ZoomFocus,
) {
	const groups = new Map<VisionFrameAnalysis, Phrase[]>();
	for (const phrase of spokenLabelPhrases(clause.words)) {
		const frame = nearestVisionFrame(frames, (phrase.startMs + phrase.endMs) / 2);
		if (!frame) continue;
		const group = groups.get(frame);
		if (group) group.push(phrase);
		else groups.set(frame, [phrase]);
	}
	const matches: Match[] = [];
	for (const [frame, phrases] of groups) {
		used.add(frame);
		for (const block of frame.textBlocks) {
			const match = scoreBlock(block, phrases, frame, focus);
			if (match) matches.push(match);
		}
	}
	matches.sort((a, b) => b.score - a.score);
	const best = matches[0];
	if (!best) return null;
	const rival = matches.find((m) => m.frame === best.frame && m !== best);
	const distinct = !rival || best.score - rival.score > 0.015;
	const strong = best.exact && (best.phrase.text.includes(" ") || best.block.confidence >= 0.85);
	return { ...best, canCreate: distinct && (hasLabelAction(clause.text) || strong) };
}
