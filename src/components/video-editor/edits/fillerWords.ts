// Filler words per transcript language. English is Cap's list (ported from Cap,
// github.com/CapSoftware/Cap, AGPL-3.0: apps/web/lib/edit-transcript.ts normalizeToken and
// isExactFillerToken). The other lists are Framelo's and stay conservative: only hesitation
// sounds that are never a real word in that language. That is why each language has its own
// list: "um" is a word in German and Portuguese, "er" in German and Dutch, "em" in Portuguese,
// "hum" in English. Spoken fillers that are also words ("este", "like", "ну", "那个") are left in.
import type { CaptionCue } from "@/lib/scene/model/captions";

type TokenTest = RegExp;

/** Hesitation sounds shared by every list. */
const HUM: TokenTest[] = [/^h+m+$/, /^m{3,}$/];

const FILLER_TOKENS = {
	// Cap: "um", "uh", "erm", "er", "ah", "hmm" in any repeat.
	en: [/^u+m+$/, /^u+h+$/, /^e+rm+$/, /^er$/, /^a+h+$/, /^h+m+$/],
	de: [/^ä+h+m*$/, /^ö+h+m*$/, /^e+h*m+$/, ...HUM],
	es: [/^e+h+$/, /^e+h*m+$/, ...HUM],
	fr: [/^e+u+h+m*$/, /^h+e+u+h*$/, /^h+u+m+$/, ...HUM],
	it: [/^e+h+$/, /^e+h*m+$/, /^u+h+m+$/, ...HUM],
	nl: [/^e+h+$/, /^e+h+m+$/, /^u+h+m*$/, /^e+u+h+$/, ...HUM],
	pt: [/^h+ã+$/, /^ã+h+$/, /^a+h+n+$/, /^h+u+m+$/, /^e+h+m+$/, /^u+h+m+$/, ...HUM],
	ru: [/^э+$/, /^э+(?:-э+)+$/, /^э+м+$/, /^м{2,}$/, /^х+м+$/],
	ja: [/^えー+と?$/, /^えっと$/, /^うー+ん$/, /^んー+$/, /^あのー+$/],
	ko: [/^음+$/, /^으+음+$/, /^흠+$/],
	zh: [/^[嗯呃]+$/],
} satisfies Record<string, TokenTest[]>;

export type FillerLanguage = keyof typeof FILLER_TOKENS;

/**
 * When the transcript's language is unknown: sounds that are a filler, and not a word, in
 * every language above. So no "um", "er", "eh" or "hum".
 */
const FALLBACK_FILLER_TOKENS: TokenTest[] = [
	...HUM,
	/^u+h+m*$/,
	/^ä+h+m*$/,
	/^ö+h+m*$/,
	/^e+h+m+$/,
	/^e+u+h+$/,
	/^э+$/,
	/^э+(?:-э+)+$/,
	/^х+м+$/,
	/^[嗯呃]+$/,
	/^음+$/,
	/^으+음+$/,
];

const FILLER_LANGUAGES: ReadonlySet<string> = new Set(Object.keys(FILLER_TOKENS));

function isFillerLanguage(language: string): language is FillerLanguage {
	return FILLER_LANGUAGES.has(language);
}

/** "pt-BR", "zh_TW", "ZH" -> "pt", "zh", "zh"; unknown or "auto" -> null. */
export function toFillerLanguage(language: string | null | undefined): FillerLanguage | null {
	const base = language?.trim().toLowerCase().split(/[-_]/)[0] ?? "";
	return isFillerLanguage(base) ? base : null;
}

const PUNCTUATION_OR_SYMBOL = /^[\p{P}\p{S}]$/u;

/**
 * Strips leading and trailing punctuation and symbols. A linear scan over code points, not a
 * `[...]+$` regex, which backtracks quadratically on long runs of punctuation.
 */
function trimPunctuation(text: string): string {
	const chars = Array.from(text);
	let start = 0;
	let end = chars.length;
	while (start < end && PUNCTUATION_OR_SYMBOL.test(chars[start])) start++;
	while (end > start && PUNCTUATION_OR_SYMBOL.test(chars[end - 1])) end--;
	return chars.slice(start, end).join("");
}

function normalizeToken(text: string) {
	return trimPunctuation(text.normalize("NFC").trim().toLocaleLowerCase());
}

/**
 * Whether one transcript word is a filler in `language` (a whisper language code). Matches
 * whole tokens only, ignoring case and surrounding punctuation. Without a language with a
 * list of its own, only the fallback sounds count.
 */
export function isFillerWord(text: string, language: FillerLanguage | null = "en") {
	const token = normalizeToken(text);
	if (!token) return false;
	const tests = language ? FILLER_TOKENS[language] : FALLBACK_FILLER_TOKENS;
	return tests.some((test) => test.test(token));
}

/** Common short words that tell Latin-script languages apart (old transcripts carry no language). */
const FUNCTION_WORDS: Partial<Record<FillerLanguage, readonly string[]>> = {
	en: ["the", "and", "you", "that", "this", "with", "what", "have", "it's"],
	de: ["und", "ich", "nicht", "ist", "das", "wir", "auch", "ein", "mit"],
	es: ["el", "los", "las", "por", "para", "pero", "está", "y", "muy"],
	fr: ["le", "les", "et", "est", "je", "vous", "pas", "des", "c'est"],
	it: ["il", "che", "è", "non", "gli", "sono", "questo", "della", "anche"],
	nl: ["het", "een", "ik", "niet", "van", "dat", "zijn", "wij", "ook"],
	pt: ["não", "você", "os", "é", "isso", "com", "eu", "uma", "também"],
};

/**
 * Best guess of a transcript's language from its words, for transcripts made before
 * captions recorded whisper's language: the script for Korean, Japanese, Chinese and Russian,
 * then common function words. Null when it is not clear.
 */
export function guessTranscriptLanguage(words: readonly string[]): FillerLanguage | null {
	const text = words.join(" ");
	const count = (pattern: RegExp) => [...text.matchAll(pattern)].length;
	const letters = count(/\p{L}/gu);
	if (letters === 0) return null;
	const share = (pattern: RegExp) => count(pattern) / letters;
	if (share(/\p{Script=Hangul}/gu) > 0.3) return "ko";
	if (share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.1) return "ja";
	if (share(/\p{Script=Han}/gu) > 0.3) return "zh";
	if (share(/\p{Script=Cyrillic}/gu) > 0.5) return "ru";

	const hits = new Map<FillerLanguage, number>();
	for (const word of words) {
		const token = normalizeToken(word);
		for (const [language, list] of Object.entries(FUNCTION_WORDS)) {
			if (list?.includes(token)) {
				const key = language as FillerLanguage;
				hits.set(key, (hits.get(key) ?? 0) + 1);
			}
		}
	}
	const ranked = [...hits].sort((left, right) => right[1] - left[1]);
	const [best, second] = ranked;
	if (!best || best[1] < 3 || (second && best[1] < second[1] * 2)) return null;
	return best[0];
}

/**
 * The language whose filler list applies to these captions: whisper's language recorded on
 * the cues (most cues win), else the language picked for captions, else a guess from the
 * words. Null means "unknown": only the fallback sounds are cut.
 */
export function resolveTranscriptFillerLanguage(
	cues: readonly CaptionCue[],
	selectedLanguage?: string | null,
): FillerLanguage | null {
	const votes = new Map<FillerLanguage, number>();
	for (const cue of cues) {
		const language = toFillerLanguage(cue.language);
		if (language) votes.set(language, (votes.get(language) ?? 0) + 1);
	}
	const recorded = [...votes].sort((left, right) => right[1] - left[1])[0];
	if (recorded) return recorded[0];
	const selected = toFillerLanguage(selectedLanguage);
	if (selected) return selected;
	return guessTranscriptLanguage(
		cues.flatMap((cue) =>
			cue.words?.length ? cue.words.map((word) => word.text) : [cue.text],
		),
	);
}

/** A few of the language's fillers, for the hint under the switch (null: unknown language). */
export function fillerExamples(language: FillerLanguage | null): string {
	return language ? FILLER_EXAMPLES[language] : "hmm, uh, ähm, euh";
}

const FILLER_EXAMPLES: Record<FillerLanguage, string> = {
	en: "um, uh, er, hmm",
	de: "äh, ähm, öh, hmm",
	es: "eh, ehm, mmm",
	fr: "euh, heu, hum",
	it: "eh, ehm, uhm",
	nl: "eh, ehm, uh, uhm",
	pt: "hã, ahn, hum",
	ru: "э, эээ, хм",
	ja: "えー, えっと, うーん",
	ko: "음, 으음, 흠",
	zh: "嗯, 呃",
};
