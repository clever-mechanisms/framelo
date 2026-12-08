// GIF output for exports. Cap (github.com/CapSoftware/Cap, AGPL-3.0) encodes GIFs with
// gifski at quality 90 and an infinite loop (crates/enc-gif/src/lib.rs). gifski is not
// bundled here, so Framelo converts the finished MP4 export with the bundled FFmpeg in two
// passes: palettegen builds one 256-colour palette from the whole clip, then paletteuse maps
// every frame onto it. Two passes (not a split filtergraph) keep memory flat, because a
// single pass has to buffer every decoded frame until palettegen has seen the last one.
import { spawn } from "node:child_process";
import { GIF_FRAME_RATES, GIF_LOOP_FOREVER } from "../../../src/lib/exporter/gifExport";

/** The most colours a GIF frame can hold. */
const GIF_PALETTE_MAX_COLORS = 256;
/**
 * `diff` weights the pixels that change between frames, so the palette spends its colours on
 * the moving cursor, zooms and typed text instead of the static background.
 */
const GIF_PALETTE_STATS_MODE = "diff";
/** Error diffusion that keeps gradients smooth without the crosshatch of Bayer dithering. */
const GIF_DITHER = "sierra2_4a";
/**
 * Pass weights for the progress bar: the palette pass only decodes, the second pass also
 * dithers and LZW-encodes every frame.
 */
export const GIF_PALETTE_PASS_WEIGHT = 0.3;

export function isSupportedGifFrameRate(value: unknown): value is number {
	return typeof value === "number" && (GIF_FRAME_RATES as readonly number[]).includes(value);
}

export function buildGifPaletteArgs({
	inputPath,
	palettePath,
	frameRate,
}: {
	inputPath: string;
	palettePath: string;
	frameRate: number;
}): string[] {
	return [
		"-hide_banner",
		"-nostdin",
		"-y",
		"-loglevel",
		"error",
		"-progress",
		"pipe:1",
		"-nostats",
		"-i",
		inputPath,
		"-an",
		// palettegen only emits its frame at the end of the clip, so FFmpeg's progress would
		// sit at 0 for the whole pass. Putting the null output first makes FFmpeg's `-progress`
		// `frame=` counter track the live frame count across FFmpeg 6–9 (FFmpeg 7.0–8.0 pin
		// multi-output `out_time_us` to palettegen's single frame at PTS 0); both branches
		// consume every frame at once, so nothing is buffered.
		"-filter_complex",
		`[0:v]fps=${frameRate},split[stats][tick];[stats]palettegen=max_colors=${GIF_PALETTE_MAX_COLORS}:stats_mode=${GIF_PALETTE_STATS_MODE}[palette]`,
		"-map",
		"[tick]",
		"-f",
		"null",
		"-",
		"-map",
		"[palette]",
		"-frames:v",
		"1",
		"-update",
		"1",
		palettePath,
	];
}

export function buildGifEncodeArgs({
	inputPath,
	palettePath,
	outputPath,
	frameRate,
}: {
	inputPath: string;
	palettePath: string;
	outputPath: string;
	frameRate: number;
}): string[] {
	return [
		"-hide_banner",
		"-nostdin",
		"-y",
		"-loglevel",
		"error",
		"-progress",
		"pipe:1",
		"-nostats",
		"-i",
		inputPath,
		"-i",
		palettePath,
		"-an",
		"-lavfi",
		// diff_mode=rectangle only re-dithers the changed area of each frame, which keeps
		// static parts of a screen recording from shimmering and the file smaller.
		`[0:v]fps=${frameRate}[frames];[frames][1:v]paletteuse=dither=${GIF_DITHER}:diff_mode=rectangle`,
		"-loop",
		String(GIF_LOOP_FOREVER),
		"-f",
		"gif",
		outputPath,
	];
}

/**
 * The latest progress timestamp in an FFmpeg `-progress` chunk, in seconds.
 * Reads `out_time_us`/`out_time_ms` and, when `frameRate` is given, also considers
 * `frame / frameRate` so FFmpeg 7.0–8.0 multi-output `trailing_dts` (which pins
 * `out_time_us` to `palettegen`'s single frame at PTS 0) still reports pass progress.
 */
export function parseFfmpegProgressSeconds(chunk: string, frameRate?: number): number | null {
	let timeSeconds: number | null = null;
	for (const match of chunk.matchAll(/^out_time_(?:us|ms)=(\d+)\s*$/gm)) {
		const microseconds = Number(match[1]);
		if (Number.isFinite(microseconds)) timeSeconds = microseconds / 1_000_000;
	}
	let frameSeconds: number | null = null;
	if (typeof frameRate === "number" && Number.isFinite(frameRate) && frameRate > 0) {
		for (const match of chunk.matchAll(/^frame=(\d+)\s*$/gm)) {
			const frames = Number(match[1]);
			if (Number.isFinite(frames)) frameSeconds = frames / frameRate;
		}
	}
	if (timeSeconds === null) return frameSeconds;
	if (frameSeconds === null) return timeSeconds;
	return Math.max(timeSeconds, frameSeconds);
}

/** Overall progress (0-1) across both passes. */
export function resolveGifTranscodeProgress(
	pass: "palette" | "encode",
	seconds: number,
	durationSec: number,
): number {
	const passProgress =
		durationSec > 0 && Number.isFinite(seconds)
			? Math.max(0, Math.min(1, seconds / durationSec))
			: 0;
	return pass === "palette"
		? passProgress * GIF_PALETTE_PASS_WEIGHT
		: GIF_PALETTE_PASS_WEIGHT + passProgress * (1 - GIF_PALETTE_PASS_WEIGHT);
}

export type GifTranscodeSpawn = (
	command: string,
	args: string[],
) => {
	stdout: NodeJS.ReadableStream | null;
	stderr: NodeJS.ReadableStream | null;
	kill: (signal?: NodeJS.Signals) => boolean;
	on: (event: "error" | "close", listener: (...args: unknown[]) => void) => unknown;
};

const defaultSpawn: GifTranscodeSpawn = (command, args) =>
	spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });

function runFfmpegPass({
	ffmpegPath,
	args,
	signal,
	progressFrameRate,
	onSeconds,
	spawnProcess,
}: {
	ffmpegPath: string;
	args: string[];
	signal?: AbortSignal;
	progressFrameRate?: number;
	onSeconds: (seconds: number) => void;
	spawnProcess: GifTranscodeSpawn;
}): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new Error("GIF conversion canceled"));
			return;
		}
		const child = spawnProcess(ffmpegPath, args);
		let stdoutBuffer = "";
		let stderr = "";
		let settled = false;
		const consumeStdout = (text: string) => {
			const seconds = parseFfmpegProgressSeconds(text, progressFrameRate);
			if (seconds !== null) onSeconds(seconds);
		};
		const finish = (error?: Error) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener("abort", onAbort);
			if (error) reject(error);
			else resolve();
		};
		const onAbort = () => {
			child.kill("SIGKILL");
			finish(new Error("GIF conversion canceled"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout?.on("data", (chunk: Buffer | string) => {
			stdoutBuffer += String(chunk);
			const lastNewline = stdoutBuffer.lastIndexOf("\n");
			if (lastNewline < 0) return;
			const complete = stdoutBuffer.slice(0, lastNewline + 1);
			stdoutBuffer = stdoutBuffer.slice(lastNewline + 1);
			consumeStdout(complete);
		});
		child.stderr?.on("data", (chunk: Buffer | string) => {
			// Only the tail matters for the error message.
			stderr = `${stderr}${String(chunk)}`.slice(-4000);
		});
		child.on("error", (error) =>
			finish(error instanceof Error ? error : new Error(String(error))),
		);
		child.on("close", (code) => {
			if (stdoutBuffer) {
				consumeStdout(stdoutBuffer);
				stdoutBuffer = "";
			}
			if (code === 0) finish();
			else
				finish(
					new Error(
						stderr.trim() ||
							`FFmpeg exited with code ${String(code)} while making the GIF`,
					),
				);
		});
	});
}

/** Converts an MP4 into a looping GIF at `frameRate`, keeping the MP4's pixel size. */
export async function transcodeMp4ToGif({
	ffmpegPath,
	inputPath,
	palettePath,
	outputPath,
	frameRate,
	durationSec,
	signal,
	onProgress,
	spawnProcess = defaultSpawn,
}: {
	ffmpegPath: string;
	inputPath: string;
	palettePath: string;
	outputPath: string;
	frameRate: number;
	durationSec: number;
	signal?: AbortSignal;
	onProgress?: (progress: number) => void;
	spawnProcess?: GifTranscodeSpawn;
}): Promise<void> {
	if (!isSupportedGifFrameRate(frameRate)) {
		throw new Error(`Unsupported GIF frame rate: ${String(frameRate)}`);
	}
	let maxProgress = 0;
	const reportProgress = (value: number) => {
		if (value < maxProgress) return;
		maxProgress = value;
		onProgress?.(value);
	};
	await runFfmpegPass({
		ffmpegPath,
		args: buildGifPaletteArgs({ inputPath, palettePath, frameRate }),
		signal,
		spawnProcess,
		progressFrameRate: frameRate,
		onSeconds: (seconds) =>
			reportProgress(resolveGifTranscodeProgress("palette", seconds, durationSec)),
	});
	await runFfmpegPass({
		ffmpegPath,
		args: buildGifEncodeArgs({ inputPath, palettePath, outputPath, frameRate }),
		signal,
		spawnProcess,
		onSeconds: (seconds) =>
			reportProgress(resolveGifTranscodeProgress("encode", seconds, durationSec)),
	});
	reportProgress(1);
}
