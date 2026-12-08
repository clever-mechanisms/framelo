import { describe, expect, it } from "vitest";
import { parseSrtCues, parseSubtitleCues } from "./parser";

describe("parseSubtitleCues (SRT and WebVTT)", () => {
	it("parses standard SRT cues including multiline text and skips malformed blocks", () => {
		const srt = [
			"1",
			"00:00:01,250 --> 00:00:03,500",
			"Hello world",
			"Second line",
			"",
			"2",
			"00:00:05,000 --> 00:00:04,000",
			"Inverted timing ignored",
			"",
			"3",
			"00:00:06,000 --> 00:00:08,100",
			"<i>Italic</i> &amp; <b>bold</b>",
		].join("\r\n");

		expect(parseSrtCues(srt)).toEqual([
			{ id: "caption-1", startMs: 1250, endMs: 3500, text: "Hello world\nSecond line" },
			{ id: "caption-2", startMs: 6000, endMs: 8100, text: "Italic & bold" },
		]);
	});

	it("parses WebVTT files with headers, NOTE/STYLE blocks, short timestamps, cue settings, and tags", () => {
		const vtt = [
			"\uFEFFWEBVTT - Demo Transcript",
			"Kind: captions",
			"Language: en",
			"",
			"NOTE",
			"This comment block should be ignored completely.",
			"",
			"STYLE",
			"::cue { color: white; }",
			"",
			"intro",
			"00:01.200 --> 00:03.750 align:start position:10%",
			"<v Alice>Welcome to <c.highlight>Framelo</c>!</v>",
			"",
			"01:02:03.400 --> 01:02:06.900 line:90%",
			"<b>Step &lt;1&gt;</b><01:02:04.000> &nbsp;done",
		].join("\n");

		expect(parseSubtitleCues(vtt)).toEqual([
			{ id: "caption-1", startMs: 1200, endMs: 3750, text: "Welcome to Framelo!" },
			{ id: "caption-2", startMs: 3_723_400, endMs: 3_726_900, text: "Step <1>  done" },
		]);
	});

	it("returns an empty array for empty or non-subtitle input", () => {
		expect(parseSubtitleCues("")).toEqual([]);
		expect(parseSubtitleCues("WEBVTT\n\nNOTE only comments")).toEqual([]);
	});
});
