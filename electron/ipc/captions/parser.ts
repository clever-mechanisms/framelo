import type {
	CaptionCuePayload,
	CaptionWordPayload,
	WhisperJsonSegment,
	WhisperJsonToken,
} from "../../ipcCore/types";

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

export function buildCaptionTextFromWords(words: CaptionWordPayload[]): string {
	return words
		.map((word, index) => `${index > 0 && word.leadingSpace ? " " : ""}${word.text}`)
		.join("")
		.trim();
}

type WhisperTokenTiming = { startMs: number; endMs: number };
type WhisperWordAccumulator = { words: CaptionWordPayload[]; nextLeadingSpace: boolean };

/** The token's text, or null for an empty token or a special token such as `[_BEG_]`. */
function readWhisperTokenText(token: unknown): string | null {
	if (!token || typeof token !== "object") {
		return null;
	}

	const tokenText = (token as WhisperJsonToken).text;
	if (typeof tokenText !== "string" || !tokenText || /^\[_[^\]]+\]$/.test(tokenText)) {
		return null;
	}
	return tokenText;
}

/** The token's rounded time span, or null when it is missing or empty. */
function readWhisperTokenTiming(token: WhisperJsonToken): WhisperTokenTiming | null {
	const from = token.offsets?.from;
	const to = token.offsets?.to;
	if (!isFiniteNumber(from) || !isFiniteNumber(to)) {
		return null;
	}

	const startMs = Math.round(from);
	const endMs = Math.round(to);
	return endMs > startMs ? { startMs, endMs } : null;
}

/**
 * Adds one non-space part of a token to the word list: punctuation joins the previous
 * word, anything else starts a new word or continues the previous one. Returns false
 * when the part needs the token's timing and the token has none.
 */
function appendWhisperWordPart(
	acc: WhisperWordAccumulator,
	part: string,
	timing: WhisperTokenTiming | null,
): boolean {
	const previousWord = acc.words.at(-1) ?? null;
	if (previousWord && !acc.nextLeadingSpace && /^\p{P}+$/u.test(part)) {
		previousWord.text += part;
		return true;
	}
	if (!timing) return false;

	if (!previousWord || acc.nextLeadingSpace) {
		acc.words.push({
			text: part,
			startMs: timing.startMs,
			endMs: timing.endMs,
			...(acc.words.length > 0 && acc.nextLeadingSpace ? { leadingSpace: true } : {}),
		});
	} else {
		previousWord.text += part;
		previousWord.endMs = Math.max(previousWord.endMs, timing.endMs);
	}

	acc.nextLeadingSpace = false;
	return true;
}

function parseWhisperJsonWords(tokens: unknown): CaptionWordPayload[] {
	if (!Array.isArray(tokens)) {
		return [];
	}

	const acc: WhisperWordAccumulator = { words: [], nextLeadingSpace: false };

	for (const token of tokens) {
		const tokenText = readWhisperTokenText(token);
		if (!tokenText) {
			continue;
		}

		const timing = readWhisperTokenTiming(token as WhisperJsonToken);
		const parts = tokenText.match(/\s+|[^\s]+/g) ?? [];

		for (const part of parts) {
			if (/^\s+$/.test(part)) {
				acc.nextLeadingSpace = acc.words.length > 0;
				continue;
			}
			if (!appendWhisperWordPart(acc, part, timing)) return [];
		}
	}

	return acc.words.filter((word) => word.text.trim().length > 0);
}

/** whisper.cpp's full JSON names the language it transcribed in (`result.language`). */
export function parseWhisperJsonLanguage(content: string): string | null {
	try {
		const language = (JSON.parse(content) as { result?: { language?: unknown } })?.result
			?.language;
		return typeof language === "string" && /^[a-z]{2,3}$/i.test(language)
			? language.toLowerCase()
			: null;
	} catch {
		return null;
	}
}

export function parseWhisperJsonCues(content: string): CaptionCuePayload[] {
	try {
		const parsed = JSON.parse(content) as {
			transcription?: unknown;
		};

		if (!Array.isArray(parsed.transcription)) {
			return [];
		}

		return parsed.transcription
			.map((segment, index) => {
				if (!segment || typeof segment !== "object") {
					return null;
				}

				const segmentData = segment as WhisperJsonSegment;
				const startMs = isFiniteNumber(segmentData.offsets?.from)
					? Math.round(segmentData.offsets.from)
					: null;
				const endMs = isFiniteNumber(segmentData.offsets?.to)
					? Math.round(segmentData.offsets.to)
					: null;
				const segmentText =
					typeof segmentData.text === "string" ? segmentData.text.trim() : "";

				if (startMs == null || endMs == null || endMs <= startMs) {
					return null;
				}

				const words = parseWhisperJsonWords(segmentData.tokens);
				const text = words.length > 0 ? buildCaptionTextFromWords(words) : segmentText;

				if (!text) {
					return null;
				}

				return {
					id: `caption-${index + 1}`,
					startMs,
					endMs,
					text,
					...(words.length > 0 ? { words } : {}),
				};
			})
			.filter((cue): cue is CaptionCuePayload => cue != null);
	} catch (error) {
		console.warn("[auto-captions] Failed to parse Whisper JSON output:", error);
		return [];
	}
}

function parseSubtitleTimestamp(value: string): number | null {
	const token = value.trim().split(/\s+/)[0] ?? "";
	const match = /^(?:(\d{1,3}):)?(\d{2}):(\d{2})[,.](\d{3})$/.exec(token);
	if (!match) {
		return null;
	}

	const [, hours = "0", minutes, seconds, milliseconds] = match;
	const minutesNum = Number(minutes);
	const secondsNum = Number(seconds);
	if (minutesNum >= 60 || secondsNum >= 60) {
		return null;
	}
	return (
		Number(hours) * 60 * 60 * 1000 +
		minutesNum * 60 * 1000 +
		secondsNum * 1000 +
		Number(milliseconds)
	);
}

const SUBTITLE_ENTITY_MAP: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&nbsp;": " ",
	"&quot;": '"',
	"&#39;": "'",
};

function cleanSubtitleText(rawLines: string[]): string {
	const joined = rawLines
		.map((line) =>
			line
				// Strip WebVTT/SRT inline formatting tags like <i>, <b>, <c.color>, <v Speaker>, <00:01.000>.
				.replaceAll(/<\/?(?:i|b|u|c|v|lang|ruby|rt|font)(?:\.[^>\s]*|\s[^>]*)?>/gi, "")
				.replaceAll(/<\d{1,2}:\d{2}(?::\d{2})?\.\d{3}>/g, "")
				.replaceAll(/&(?:amp|lt|gt|nbsp|quot|#39);/gi, (entity) => {
					return SUBTITLE_ENTITY_MAP[entity.toLowerCase()] ?? entity;
				})
				.trim(),
		)
		.filter((line) => line.length > 0)
		.join("\n")
		.trim();
	return joined;
}

function isSkippedVttBlock(firstLine: string): boolean {
	return /^(?:WEBVTT(?:\s|$)|NOTE(?:\s|$)|STYLE(?:\s|$)|REGION(?:\s|$))/i.test(firstLine);
}

/** Parses both SubRip (`.srt`) and WebVTT (`.vtt`) subtitle files into caption cues. */
export function parseSubtitleCues(content: string): CaptionCuePayload[] {
	const normalized = content
		.replace(/^\uFEFF/, "")
		.replaceAll("\r\n", "\n")
		.replaceAll("\r", "\n");
	const cues: CaptionCuePayload[] = [];

	for (const block of normalized.split(/\n{2,}/)) {
		const lines = block.split("\n").map((line) => line.trim());
		const firstNonEmpty = lines.find((line) => line.length > 0);
		if (!firstNonEmpty || isSkippedVttBlock(firstNonEmpty)) {
			continue;
		}

		const timingIndex = lines.findIndex((line) => line.includes("-->"));
		if (timingIndex < 0) {
			continue;
		}

		const timingLine = lines[timingIndex];
		const arrowParts = timingLine.split("-->");
		if (arrowParts.length < 2) {
			continue;
		}

		const startMs = parseSubtitleTimestamp(arrowParts[0]);
		const endMs = parseSubtitleTimestamp(arrowParts[1]);
		if (startMs == null || endMs == null || endMs <= startMs) {
			continue;
		}

		const text = cleanSubtitleText(lines.slice(timingIndex + 1));
		if (!text) {
			continue;
		}

		cues.push({
			id: `caption-${cues.length + 1}`,
			startMs,
			endMs,
			text,
		});
	}

	return cues;
}

export function parseSrtCues(content: string): CaptionCuePayload[] {
	return parseSubtitleCues(content);
}

export function shouldRetryWhisperWithoutJson(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /(?:unknown|unrecognized|unsupported) (?:argument|option)[:\s=]+['"]?--?(?:ojf|output-json-full)\b/i.test(
		message,
	);
}
