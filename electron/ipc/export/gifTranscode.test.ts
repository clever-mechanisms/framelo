import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
	buildGifEncodeArgs,
	buildGifPaletteArgs,
	GIF_PALETTE_PASS_WEIGHT,
	type GifTranscodeSpawn,
	parseFfmpegProgressSeconds,
	resolveGifTranscodeProgress,
	transcodeMp4ToGif,
} from "./gifTranscode";

describe("GIF FFmpeg arguments", () => {
	it("builds a palette from the whole clip at the GIF frame rate", () => {
		const args = buildGifPaletteArgs({
			inputPath: "/tmp/in.mp4",
			palettePath: "/tmp/palette.png",
			frameRate: 15,
		});
		expect(args).toContain("-an");
		expect(args[args.indexOf("-i") + 1]).toBe("/tmp/in.mp4");
		expect(args[args.indexOf("-filter_complex") + 1]).toBe(
			"[0:v]fps=15,split[stats][tick];[stats]palettegen=max_colors=256:stats_mode=diff[palette]",
		);
		// The null output comes first so `-progress` `frame=` counts frames on FFmpeg 7.0–8.0;
		// the palette PNG is written once at the end of the clip.
		const tickIndex = args.indexOf("[tick]");
		expect(args.slice(tickIndex - 1, tickIndex + 4)).toEqual([
			"-map",
			"[tick]",
			"-f",
			"null",
			"-",
		]);
		expect(args.slice(tickIndex + 4)).toEqual([
			"-map",
			"[palette]",
			"-frames:v",
			"1",
			"-update",
			"1",
			"/tmp/palette.png",
		]);
	});

	it("maps every frame onto the palette and loops forever", () => {
		const args = buildGifEncodeArgs({
			inputPath: "/tmp/in.mp4",
			palettePath: "/tmp/palette.png",
			outputPath: "/tmp/out.gif",
			frameRate: 25,
		});
		expect(args.filter((arg) => arg === "-i")).toHaveLength(2);
		expect(args[args.indexOf("-lavfi") + 1]).toBe(
			"[0:v]fps=25[frames];[frames][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle",
		);
		expect(args[args.indexOf("-loop") + 1]).toBe("0");
		expect(args[args.indexOf("-f") + 1]).toBe("gif");
		expect(args.at(-1)).toBe("/tmp/out.gif");
	});

	it("is deterministic", () => {
		const options = { inputPath: "a", palettePath: "b", outputPath: "c", frameRate: 10 };
		expect(buildGifEncodeArgs(options)).toEqual(buildGifEncodeArgs(options));
		expect(buildGifPaletteArgs(options)).toEqual(buildGifPaletteArgs(options));
	});
});

describe("parseFfmpegProgressSeconds", () => {
	it("reads the latest out_time in a chunk", () => {
		expect(
			parseFfmpegProgressSeconds(
				"frame=3\nout_time_us=500000\nout_time_ms=500000\nprogress=continue\nout_time_us=1250000\n",
			),
		).toBe(1.25);
	});

	it("ignores chunks without a numeric time", () => {
		expect(parseFfmpegProgressSeconds("out_time_us=N/A\nprogress=continue\n")).toBeNull();
		expect(parseFfmpegProgressSeconds("")).toBeNull();
	});

	it("falls back to frame / frameRate when FFmpeg 7.0–8.0 pins multi-output out_time_us to palettegen", () => {
		expect(
			parseFfmpegProgressSeconds("frame=5\nout_time_us=N/A\nprogress=continue\n", 10),
		).toBe(0.5);
		expect(parseFfmpegProgressSeconds("frame=10\nout_time_us=100000\nprogress=end\n", 10)).toBe(
			1,
		);
	});
});

describe("resolveGifTranscodeProgress", () => {
	it("weights the palette pass before the encode pass", () => {
		expect(resolveGifTranscodeProgress("palette", 0, 10)).toBe(0);
		expect(resolveGifTranscodeProgress("palette", 10, 10)).toBeCloseTo(GIF_PALETTE_PASS_WEIGHT);
		expect(resolveGifTranscodeProgress("encode", 0, 10)).toBeCloseTo(GIF_PALETTE_PASS_WEIGHT);
		expect(resolveGifTranscodeProgress("encode", 10, 10)).toBe(1);
	});

	it("clamps overshoot and handles an unknown duration", () => {
		expect(resolveGifTranscodeProgress("encode", 20, 10)).toBe(1);
		expect(resolveGifTranscodeProgress("palette", -1, 10)).toBe(0);
		expect(resolveGifTranscodeProgress("palette", 5, 0)).toBe(0);
		expect(resolveGifTranscodeProgress("encode", Number.NaN, 10)).toBeCloseTo(
			GIF_PALETTE_PASS_WEIGHT,
		);
	});
});

type FakeRun = { args: string[]; exitCode: number; stdout?: string; stderr?: string };

function createFakeSpawn(runs: FakeRun[]) {
	const calls: string[][] = [];
	const kills: string[] = [];
	const spawnProcess: GifTranscodeSpawn = (_command, args) => {
		const run = runs[calls.length];
		calls.push(args);
		const child = new EventEmitter() as EventEmitter & {
			stdout: PassThrough;
			stderr: PassThrough;
			kill: (signal?: NodeJS.Signals) => boolean;
		};
		child.stdout = new PassThrough();
		child.stderr = new PassThrough();
		child.kill = (signal) => {
			kills.push(String(signal));
			setTimeout(() => child.emit("close", null), 0);
			return true;
		};
		if (run && run.exitCode >= 0) {
			setTimeout(() => {
				if (run.stdout) child.stdout.write(run.stdout);
				if (run.stderr) child.stderr.write(run.stderr);
				setTimeout(() => child.emit("close", run.exitCode), 0);
			}, 0);
		}
		return child;
	};
	return { spawnProcess, calls, kills };
}

const baseOptions = {
	ffmpegPath: "/bin/ffmpeg",
	inputPath: "/tmp/in.mp4",
	palettePath: "/tmp/palette.png",
	outputPath: "/tmp/out.gif",
	frameRate: 15,
	durationSec: 4,
};

describe("transcodeMp4ToGif", () => {
	it("runs the palette pass, then the encode pass, and reports rising progress", async () => {
		const { spawnProcess, calls } = createFakeSpawn([
			{ args: [], exitCode: 0, stdout: "out_time_us=2000000\n" },
			{ args: [], exitCode: 0, stdout: "out_time_us=2000000\nout_time_us=4000000\n" },
		]);
		const progress: number[] = [];
		await transcodeMp4ToGif({
			...baseOptions,
			spawnProcess,
			onProgress: (value) => progress.push(value),
		});
		expect(calls).toHaveLength(2);
		expect(calls[0]).toContain("/tmp/palette.png");
		expect(calls[1].at(-1)).toBe("/tmp/out.gif");
		expect(progress).toEqual([...progress].sort((a, b) => a - b));
		expect(progress.at(-1)).toBe(1);
	});

	it("reports palette progress from frame counts when out_time_us lags on FFmpeg 7.0–8.0", async () => {
		const { spawnProcess } = createFakeSpawn([
			{
				args: [],
				exitCode: 0,
				stdout: "frame=30\nout_time_us=N/A\nprogress=continue\nframe=60\nout_time_us=66667\nprogress=end\n",
			},
			{ args: [], exitCode: 0, stdout: "out_time_us=0\nout_time_us=4000000\n" },
		]);
		const progress: number[] = [];
		await transcodeMp4ToGif({
			...baseOptions,
			spawnProcess,
			onProgress: (value) => progress.push(value),
		});
		expect(progress).toContain(GIF_PALETTE_PASS_WEIGHT);
		expect(progress).toEqual([...progress].sort((a, b) => a - b));
		expect(progress.at(-1)).toBe(1);
	});

	it("rejects frame rates Cap does not offer without starting FFmpeg", async () => {
		const { spawnProcess, calls } = createFakeSpawn([]);
		await expect(
			transcodeMp4ToGif({ ...baseOptions, frameRate: 60, spawnProcess }),
		).rejects.toThrow("Unsupported GIF frame rate");
		expect(calls).toHaveLength(0);
	});

	it("stops after a failed palette pass and surfaces FFmpeg's error", async () => {
		const { spawnProcess, calls } = createFakeSpawn([
			{ args: [], exitCode: 1, stderr: "Invalid data found when processing input\n" },
		]);
		await expect(transcodeMp4ToGif({ ...baseOptions, spawnProcess })).rejects.toThrow(
			"Invalid data found",
		);
		expect(calls).toHaveLength(1);
	});

	it("kills FFmpeg when aborted", async () => {
		const { spawnProcess, kills } = createFakeSpawn([{ args: [], exitCode: -1 }]);
		const controller = new AbortController();
		const pending = transcodeMp4ToGif({
			...baseOptions,
			spawnProcess,
			signal: controller.signal,
		});
		controller.abort();
		await expect(pending).rejects.toThrow("canceled");
		expect(kills).toEqual(["SIGKILL"]);
	});

	it("does not start when already aborted", async () => {
		const { spawnProcess, calls } = createFakeSpawn([]);
		const controller = new AbortController();
		controller.abort();
		const onProgress = vi.fn();
		await expect(
			transcodeMp4ToGif({
				...baseOptions,
				spawnProcess,
				signal: controller.signal,
				onProgress,
			}),
		).rejects.toThrow("canceled");
		expect(calls).toHaveLength(0);
		expect(onProgress).not.toHaveBeenCalled();
	});
});
