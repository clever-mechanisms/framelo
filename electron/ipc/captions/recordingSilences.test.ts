import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	combineSourceSilences,
	detectRecordingSilences,
	intersectSilenceLists,
	parseMediaDurationMs,
	parseSourceSilences,
	resolveSilenceNoiseDb,
	toVideoTimeSilences,
} from "./recordingSilences";

const ffmpegPath = (() => {
	try {
		const resolved = createRequire(import.meta.url)("ffmpeg-static");
		return typeof resolved === "string" && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
})();

const INF = Number.POSITIVE_INFINITY;

describe("parseMediaDurationMs", () => {
	it("reads the input's Duration line", () => {
		const stderr =
			"Input #0, mov,mp4,m4a, from 'a.mp4':\n  Duration: 00:01:02.50, start: 0.000000, bitrate: 1 kb/s";
		expect(parseMediaDurationMs(stderr)).toBe(62_500);
		expect(parseMediaDurationMs("  Duration: 01:00:00.00,")).toBe(3_600_000);
	});

	it("returns null when ffmpeg reports no duration", () => {
		expect(parseMediaDurationMs("  Duration: N/A, bitrate: N/A")).toBeNull();
		expect(parseMediaDurationMs("")).toBeNull();
	});
});

describe("toVideoTimeSilences", () => {
	it("shifts a delayed sidecar onto video time, silent before it starts and after it ends", () => {
		expect(
			toVideoTimeSilences(
				{
					silences: [
						{ startMs: 1000, endMs: 2000 },
						{ startMs: 9000, endMs: INF },
					],
					durationMs: 10_000,
				},
				300,
			),
		).toEqual([
			{ startMs: 0, endMs: 300 },
			{ startMs: 1300, endMs: 2300 },
			{ startMs: 9300, endMs: INF },
		]);
	});

	it("leaves an undelayed source alone and merges touching spans", () => {
		expect(
			toVideoTimeSilences(
				{
					silences: [
						{ startMs: 0, endMs: 600 },
						{ startMs: 600, endMs: 900 },
					],
					durationMs: null,
				},
				0,
			),
		).toEqual([{ startMs: 0, endMs: 900 }]);
	});
});

describe("intersectSilenceLists", () => {
	it("keeps only spans every source is silent in", () => {
		expect(
			intersectSilenceLists([
				[
					{ startMs: 0, endMs: 1000 },
					{ startMs: 2000, endMs: 5000 },
				],
				[
					{ startMs: 500, endMs: 2500 },
					{ startMs: 3000, endMs: INF },
				],
			]),
		).toEqual([
			{ startMs: 500, endMs: 1000 },
			{ startMs: 2000, endMs: 2500 },
			{ startMs: 3000, endMs: 5000 },
		]);
	});

	it("passes one source through and has nothing for no sources", () => {
		const one = [{ startMs: 100, endMs: 900 }];
		expect(intersectSilenceLists([one])).toEqual(one);
		expect(intersectSilenceLists([])).toEqual([]);
	});
});

describe("combineSourceSilences", () => {
	it("drops spans the intersection made shorter than the detector minimum and clamps to the video", () => {
		const silences = combineSourceSilences(
			[
				{
					silences: {
						silences: [
							{ startMs: 1000, endMs: 3000 },
							{ startMs: 8000, endMs: INF },
						],
						durationMs: 12_000,
					},
					startDelayMs: 0,
				},
				{
					silences: {
						silences: [
							{ startMs: 2700, endMs: 4000 },
							{ startMs: 7000, endMs: INF },
						],
						durationMs: 12_000,
					},
					startDelayMs: 0,
				},
			],
			10_000,
		);
		// [2700, 3000] is only 300 ms: below the 0.5 s silencedetect minimum.
		expect(silences).toEqual([{ startMs: 8000, endMs: 10_000 }]);
	});

	it("is deterministic for the same input", () => {
		const input = [
			{
				silences: { silences: [{ startMs: 500, endMs: 1500 }], durationMs: 5000 },
				startDelayMs: 120,
			},
		];
		expect(combineSourceSilences(input, 6000)).toEqual(combineSourceSilences(input, 6000));
		expect(combineSourceSilences(input, 6000)).toEqual([
			{ startMs: 620, endMs: 1620 },
			{ startMs: 5120, endMs: 6000 },
		]);
	});
});

describe("parseSourceSilences", () => {
	// Real ffmpeg 6.0 stderr (bundled ffmpeg-static) for a 6 s video whose audio is silent.
	const silentToEof = [
		"  Duration: 00:00:06.00, start: 0.000000, bitrate: 814 kb/s",
		"[silencedetect @ 0x6] silence_start: 0",
		"size=N/A time=00:00:05.97 bitrate=N/A speed=2.2e+03x    ",
		"video:0kB audio:1124kB subtitle:0kB other streams:0kB global headers:0kB muxing overhead: unknown",
		"[silencedetect @ 0x6] silence_end: 5.99467 | silence_duration: 5.99467",
	].join("\n");

	it("reads the end-of-input flush as silent to the end, so a quiet ending reaches the edge", () => {
		expect(parseSourceSilences(silentToEof)).toEqual({
			silences: [{ startMs: 0, endMs: INF }],
			durationMs: 6000,
		});
		// The whole 6 s video is one silence, so the planner sees it cover everything.
		expect(
			combineSourceSilences(
				[{ silences: parseSourceSilences(silentToEof), startDelayMs: 0 }],
				6000,
			),
		).toEqual([{ startMs: 0, endMs: 6000 }]);
	});

	it("keeps silences that end before the input does", () => {
		const stderr = [
			"  Duration: 00:00:10.00, start: 0.000000, bitrate: 871 kb/s",
			"[silencedetect @ 0x6] silence_start: 2.02014",
			"[silencedetect @ 0x6] silence_end: 5.01551 | silence_duration: 2.99537",
			"size=N/A time=00:00:09.98 bitrate=N/A speed=2e+03x    ",
			"video:0kB audio:1722kB subtitle:0kB other streams:0kB global headers:0kB muxing overhead: unknown",
		].join("\n");
		expect(parseSourceSilences(stderr).silences).toEqual([{ startMs: 2020, endMs: 5016 }]);
		// Older ffmpeg never closes the trailing silence: it already runs to the end.
		expect(
			parseSourceSilences("[silencedetect @ 0x6] silence_start: 7\nsize=N/A time=00:00:09.98")
				.silences,
		).toEqual([{ startMs: 7000, endMs: INF }]);
	});
});

describe("resolveSilenceNoiseDb", () => {
	it("keeps whole dB within -60…-20 and falls back to the caption pipeline's -30 dB", () => {
		expect(resolveSilenceNoiseDb(-45)).toBe(-45);
		expect(resolveSilenceNoiseDb(-44.6)).toBe(-45);
		expect(resolveSilenceNoiseDb(-90)).toBe(-60);
		expect(resolveSilenceNoiseDb(0)).toBe(-20);
		expect(resolveSilenceNoiseDb(undefined)).toBe(-30);
		expect(resolveSilenceNoiseDb(Number.NaN)).toBe(-30);
		expect(resolveSilenceNoiseDb("-50")).toBe(-30);
	});
});

describe.skipIf(!ffmpegPath)("detectRecordingSilences threshold (real ffmpeg)", () => {
	let directory: string;
	let clip: string;
	beforeAll(() => {
		directory = mkdtempSync(join(tmpdir(), "framelo-silence-threshold-"));
		clip = join(directory, "levels.wav");
		// 10 s of 440 Hz: -10 dBFS 0-2 s, -40 dBFS 2-5 s, -10 dBFS 5-7 s, digital silence 7-10 s.
		const level = "if(lt(t,2),0.3162,if(lt(t,5),0.01,if(lt(t,7),0.3162,0)))";
		const result = spawnSync(ffmpegPath as string, [
			"-hide_banner",
			"-y",
			"-f",
			"lavfi",
			"-i",
			`aevalsrc='${level}*sin(2*PI*440*t)':s=48000:d=10`,
			clip,
		]);
		expect(result.status).toBe(0);
	});
	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	const detect = (noiseDb?: number) =>
		detectRecordingSilences(
			ffmpegPath as string,
			[{ path: clip, startDelayMs: 0 }],
			10_000,
			noiseDb === undefined ? {} : { noiseDb },
		);
	const rounded = (result: Awaited<ReturnType<typeof detect>>) =>
		result.hasAudio
			? result.silences.map((span) => [
					Math.round(span.startMs / 100) / 10,
					Math.round(span.endMs / 100) / 10,
				])
			: null;

	it("hears the -40 dB stretch as a pause at the default -30 dB, but not at -50 dB", async () => {
		expect(rounded(await detect())).toEqual([
			[2, 5],
			[7, 10],
		]);
		expect(rounded(await detect(-30))).toEqual([
			[2, 5],
			[7, 10],
		]);
		expect(rounded(await detect(-50))).toEqual([[7, 10]]);
	});
});
