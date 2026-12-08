import type { CaptionCue, CaptionCueWord } from "../model/captions";
import { deicticPhrases, normalizeSpeech } from "./speechCadenceLexicon";

export type SpeechCue = Pick<
	CaptionCue,
	"id" | "startMs" | "endMs" | "text" | "words" | "language"
>;
type SpokenWord = CaptionCueWord & { language?: string };
export interface SpeechClause {
	startMs: number;
	endMs: number;
	text: string;
	language?: string;
	words: SpokenWord[];
}

function timedWords(cue: SpeechCue): SpokenWord[] {
	if (!Number.isFinite(cue.startMs) || !Number.isFinite(cue.endMs) || cue.endMs <= cue.startMs)
		return [];
	const valid = cue.words?.filter(
		(w) =>
			w.text.trim() &&
			Number.isFinite(w.startMs) &&
			Number.isFinite(w.endMs) &&
			w.endMs > w.startMs,
	);
	if (valid?.length) return valid.map((w) => ({ ...w, language: cue.language }));
	const tokens = cue.text.trim().split(/\s+/).filter(Boolean);
	const span = (cue.endMs - cue.startMs) / tokens.length;
	return tokens.map((text, i) => ({
		text,
		language: cue.language,
		startMs: cue.startMs + span * i,
		endMs: cue.startMs + span * (i + 1),
	}));
}

export function buildSpeechClauses(cues: readonly SpeechCue[], minPauseGapMs = 300) {
	const words = cues.flatMap(timedWords).sort((a, b) => a.startMs - b.startMs);
	const clauses: SpeechClause[] = [];
	for (const word of words) {
		const prev = clauses.at(-1);
		const gap = word.startMs - (prev?.endMs ?? 0);
		if (
			!prev ||
			gap >= minPauseGapMs ||
			(gap >= 180 && /[.!?;:—]["'”’)]*$/.test(prev.words.at(-1)?.text.trim() ?? ""))
		) {
			clauses.push({ ...word, words: [word] });
		} else {
			prev.endMs = Math.max(prev.endMs, word.endMs);
			prev.words.push(word);
		}
	}
	for (const clause of clauses) clause.text = clause.words.map((w) => w.text.trim()).join(" ");
	return clauses;
}

export interface DeicticHit {
	phrase: string;
	startMs: number;
	endMs: number;
	clause: SpeechClause;
}

export function detectDeicticCues(clauses: readonly SpeechClause[]): DeicticHit[] {
	return clauses.flatMap((clause) => {
		const tokens = clause.words.flatMap((word) =>
			normalizeSpeech(word.text)
				.split(" ")
				.filter(Boolean)
				.map((text) => ({ text, word })),
		);
		const hits: DeicticHit[] = [];
		for (let i = 0; i < tokens.length; i++) {
			for (let size = Math.min(4, tokens.length - i); size > 0; size--) {
				const phrase = tokens
					.slice(i, i + size)
					.map((t) => t.text)
					.join(" ");
				if (deicticPhrases.has(phrase)) {
					hits.push({
						phrase,
						startMs: tokens[i].word.startMs,
						endMs: tokens[i + size - 1].word.endMs,
						clause,
					});
					i += size - 1;
					break;
				}
			}
		}
		return hits;
	});
}
