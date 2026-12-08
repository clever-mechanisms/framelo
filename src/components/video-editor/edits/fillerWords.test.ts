import { describe, expect, it } from "vitest";
import type { CaptionCue } from "@/lib/scene/model/captions";
import {
	fillerExamples,
	guessTranscriptLanguage,
	isFillerWord,
	resolveTranscriptFillerLanguage,
	toFillerLanguage,
} from "./fillerWords";

describe("isFillerWord per language", () => {
	it("finds each language's own hesitation sounds", () => {
		const fillers: Array<[Parameters<typeof isFillerWord>[1], string[]]> = [
			["de", ["äh", "Ähm,", "ääh", "öhm", "ehm", "hmm"]],
			["es", ["eh", "Ehm…", "emm", "mmm"]],
			["fr", ["euh", "Euh…", "heu", "hum", "hmm"]],
			["it", ["eh", "ehm", "uhm", "mmm"]],
			["nl", ["eh", "ehm", "uh", "uhm", "euh"]],
			["pt", ["hã", "ãh", "ahn", "hum", "ehm"]],
			["ru", ["э", "Эээ,", "э-э", "эм", "мм", "хм"]],
			["ja", ["えー", "えーと", "えっと", "うーん"]],
			["ko", ["음", "음…", "으음", "흠"]],
			["zh", ["嗯", "呃", "嗯，", "嗯嗯"]],
		];
		for (const [language, words] of fillers) {
			for (const word of words)
				expect(isFillerWord(word, language), `${language} ${word}`).toBe(true);
		}
	});

	it("never cuts a real word of that language", () => {
		const words: Array<[Parameters<typeof isFillerWord>[1], string[]]> = [
			["de", ["um", "er", "ah", "ehe", "mehr", "ähnlich"]],
			["es", ["este", "e", "pues", "bueno", "mm"]],
			["fr", ["ben", "bah", "eh", "en", "heure"]],
			["it", ["cioè", "e", "ah", "uhm-uhm"]],
			["nl", ["er", "em", "um", "en"]],
			["pt", ["um", "em", "é", "né", "tipo", "eh"]],
			["ru", ["ну", "а", "это", "эх", "мама"]],
			["ja", ["ええ", "あの", "えび"]],
			["ko", ["어", "음식", "그"]],
			["zh", ["啊", "那个", "额", "嗯好"]],
		];
		for (const [language, list] of words) {
			for (const word of list)
				expect(isFillerWord(word, language), `${language} ${word}`).toBe(false);
		}
	});

	it("keeps Cap's English list as the default", () => {
		for (const word of ["um", "uh", "erm", "er", "ah", "hmm"]) {
			expect(isFillerWord(word)).toBe(true);
			expect(isFillerWord(word, "en")).toBe(true);
		}
		expect(isFillerWord("äh")).toBe(false);
		expect(isFillerWord("hum")).toBe(false);
	});

	it("ignores surrounding punctuation and symbols, including astral ones", () => {
		expect(isFillerWord("¡¿«um»?!")).toBe(true);
		expect(isFillerWord("😅uh…")).toBe(true);
		expect(isFillerWord("u.h")).toBe(false);
		expect(isFillerWord("!!!")).toBe(false);
	});

	it("trims long punctuation runs in linear time", () => {
		const adversarial = `um${"!".repeat(50_000)}x`;
		const start = performance.now();
		expect(isFillerWord(adversarial)).toBe(false);
		expect(isFillerWord(`${"!".repeat(50_000)}um${"?".repeat(50_000)}`)).toBe(true);
		expect(performance.now() - start).toBeLessThan(500);
	});

	it("cuts only sounds that are no word anywhere when the language is unknown", () => {
		for (const word of ["hmm", "uh", "uhm", "ähm", "euh", "эээ", "嗯", "음"]) {
			expect(isFillerWord(word, null), word).toBe(true);
		}
		for (const word of ["um", "er", "eh", "em", "ah", "hum", "este", ""]) {
			expect(isFillerWord(word, null), word).toBe(false);
		}
	});
});

describe("toFillerLanguage", () => {
	it("reduces whisper and locale tags to a language with a list", () => {
		expect(toFillerLanguage("de")).toBe("de");
		expect(toFillerLanguage("pt-BR")).toBe("pt");
		expect(toFillerLanguage("zh_TW")).toBe("zh");
		expect(toFillerLanguage("EN")).toBe("en");
		expect(toFillerLanguage("auto")).toBeNull();
		expect(toFillerLanguage("pl")).toBeNull();
		expect(toFillerLanguage("constructor")).toBeNull();
		expect(toFillerLanguage(undefined)).toBeNull();
	});
});

function cue(id: string, text: string, language?: string): CaptionCue {
	const words = text.split(" ").map((word, index) => ({
		text: word,
		startMs: index * 300,
		endMs: index * 300 + 200,
	}));
	return {
		id,
		startMs: 0,
		endMs: words.length * 300,
		text,
		words,
		...(language ? { language } : {}),
	};
}

describe("resolveTranscriptFillerLanguage", () => {
	it("uses whisper's language recorded on the cues, most cues winning", () => {
		const cues = [cue("a", "äh ja", "de"), cue("b", "und so", "de"), cue("c", "yes", "en")];
		expect(resolveTranscriptFillerLanguage(cues, "en")).toBe("de");
	});

	it("falls back to the language picked for captions, then to a guess from the words", () => {
		const german = [cue("a", "ich bin nicht sicher, das ist auch gut und ich")];
		expect(resolveTranscriptFillerLanguage(german, "it")).toBe("it");
		expect(resolveTranscriptFillerLanguage(german, "auto")).toBe("de");
		expect(resolveTranscriptFillerLanguage([cue("a", "hmm")], "auto")).toBeNull();
		expect(resolveTranscriptFillerLanguage([], "auto")).toBeNull();
	});
});

describe("guessTranscriptLanguage", () => {
	it("tells scripts and common Latin-script languages apart", () => {
		expect(guessTranscriptLanguage(["음", "그러니까", "이건", "좋아요"])).toBe("ko");
		expect(guessTranscriptLanguage(["えっと", "これは", "テスト"])).toBe("ja");
		expect(guessTranscriptLanguage(["嗯", "我们", "开始吧"])).toBe("zh");
		expect(guessTranscriptLanguage(["эээ", "ну", "давайте", "начнём"])).toBe("ru");
		expect(
			guessTranscriptLanguage("so this is the thing that you have with the app".split(" ")),
		).toBe("en");
		expect(guessTranscriptLanguage("não sei se você viu isso com os amigos é".split(" "))).toBe(
			"pt",
		);
		expect(
			guessTranscriptLanguage(
				"je pense que vous avez les clés et c'est pas grave".split(" "),
			),
		).toBe("fr");
	});

	it("does not guess from too little or mixed text", () => {
		expect(guessTranscriptLanguage(["the", "und"])).toBeNull();
		expect(guessTranscriptLanguage(["the", "and", "you", "und", "ich", "nicht"])).toBeNull();
		expect(guessTranscriptLanguage(["123"])).toBeNull();
	});
});

describe("fillerExamples", () => {
	it("names the language's own fillers, or neutral ones when it is unknown", () => {
		expect(fillerExamples("de")).toContain("äh");
		expect(fillerExamples("en")).toContain("um");
		expect(fillerExamples(null)).not.toContain("um");
	});
});
