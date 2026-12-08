import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSourceTrackIdFromPath } from "../../../src/lib/exporter/audioProcessorShared";
import {
	cleanMicTrack,
	getVoiceCleanupCachePath,
	probeVoiceCleanupSupport,
	pruneVoiceCleanupCache,
} from "./voiceCleanup";

const ffmpegPath = (() => {
	try {
		const resolved = createRequire(import.meta.url)("ffmpeg-static");
		return typeof resolved === "string" && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
})();

const RATE = 48_000;
// Speech-like tone bursts every other second, the reference the cleaned file is compared with.
const VOICE =
	"0.08*(sin(2*PI*180*t)+0.5*sin(2*PI*360*t)+0.3*sin(2*PI*720*t)+0.2*sin(2*PI*1440*t))*gt(sin(PI*t)\\,0)";

function decode(file: string): Float32Array {
	const buffer = execFileSync(
		ffmpegPath as string,
		["-v", "error", "-i", file, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
	return new Float32Array(
		buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length),
	);
}

function rmsDb(samples: Float32Array, fromSec: number, toSec: number, reference?: Float32Array) {
	let sum = 0;
	const start = Math.round(fromSec * RATE);
	const end = Math.round(toSec * RATE);
	for (let index = start; index < end; index += 1) {
		const value = samples[index] - (reference ? reference[index] : 0);
		sum += value * value;
	}
	return 10 * Math.log10(sum / (end - start) + 1e-20);
}

describe.skipIf(!ffmpegPath)("voice cleanup with FFmpeg", () => {
	let directory: string;
	let cacheDir: string;
	let reference: Float32Array;
	let noisyWav: string;

	beforeAll(() => {
		directory = mkdtempSync(join(tmpdir(), "framelo-voice-cleanup-"));
		cacheDir = join(directory, "cache");
		const cleanWav = join(directory, "voice.wav");
		noisyWav = join(directory, "take.mic.wav");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`aevalsrc=${VOICE}:s=${RATE}:d=6`,
			"-c:a",
			"pcm_f32le",
			cleanWav,
		]);
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-i",
			cleanWav,
			"-f",
			"lavfi",
			"-i",
			`anoisesrc=c=pink:a=0.01:d=6:r=${RATE}:seed=7`,
			"-filter_complex",
			"[0][1]amix=inputs=2:normalize=0",
			"-ac",
			"1",
			"-c:a",
			"pcm_f32le",
			noisyWav,
		]);
		reference = decode(cleanWav);
	});

	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	it("finds afftdn and measures its latency", async () => {
		const support = await probeVoiceCleanupSupport(ffmpegPath as string);
		expect(support.supported).toBe(true);
		if (support.supported) {
			expect(support.latencySamples).toBeGreaterThan(0);
			expect(support.latencySamples).toBeLessThan(RATE / 2);
		}
	});

	it("reports a binary that cannot run as unsupported instead of failing", async () => {
		const result = await cleanMicTrack({
			ffmpegPath: join(directory, "no-ffmpeg-here"),
			sourcePath: noisyWav,
			level: "balanced",
			cacheDir,
		});
		expect(result.status).toBe("unsupported");
	});

	it("writes an aligned, equally long, quieter copy and leaves the original untouched", async () => {
		const originalHash = createHash("sha256").update(readFileSync(noisyWav)).digest("hex");
		const progress: number[] = [];
		const result = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: noisyWav,
			level: "balanced",
			cacheDir,
			onProgress: (value) => progress.push(value),
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		expect(result.path.startsWith(cacheDir)).toBe(true);
		expect(result.path.endsWith(".mic.wav")).toBe(true);
		expect(getSourceTrackIdFromPath(result.path)).toBe("mic");
		expect(createHash("sha256").update(readFileSync(noisyWav)).digest("hex")).toBe(
			originalHash,
		);
		expect(progress.length).toBeGreaterThan(0);

		const noisy = decode(noisyWav);
		const cleaned = decode(result.path);
		// Same length, so trims, clips and speed regions map onto it like onto the original.
		expect(cleaned.length).toBe(noisy.length);
		// Pauses (1-2 s, 3-4 s, 5-6 s): Balanced keeps 10% of the raw noise, so >= 15 dB less.
		for (const [from, to] of [
			[1.2, 1.8],
			[3.2, 3.8],
			[5.2, 5.8],
		]) {
			expect(rmsDb(cleaned, from, to)).toBeLessThan(rmsDb(noisy, from, to) - 15);
		}
		// Speech stays in place: subtracting the clean voice leaves less than the raw noise did.
		// A misaligned copy (afftdn's latency not cancelled) would leave the voice itself.
		expect(rmsDb(cleaned, 2.2, 2.8, reference)).toBeLessThan(rmsDb(noisy, 2.2, 2.8, reference));
	});

	it("reuses the cached copy and keys it by level", async () => {
		const first = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: noisyWav,
			level: "balanced",
			cacheDir,
		});
		const again = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: noisyWav,
			level: "balanced",
			cacheDir,
		});
		const strong = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: noisyWav,
			level: "strong",
			cacheDir,
		});
		expect(first.status === "ready" && again.status === "ready").toBe(true);
		if (first.status !== "ready" || again.status !== "ready" || strong.status !== "ready") {
			throw new Error("expected cleaned files");
		}
		expect(again.path).toBe(first.path);
		expect(strong.path).not.toBe(first.path);
		const strongSamples = decode(strong.path);
		const balancedSamples = decode(first.path);
		expect(rmsDb(strongSamples, 3.2, 3.8)).toBeLessThan(rmsDb(balancedSamples, 3.2, 3.8));
		expect(statSync(first.path).size).toBeGreaterThan(0);
	});

	it("keeps AAC sidecars as .mic.m4a", async () => {
		const m4a = join(directory, "take2.mic.m4a");
		execFileSync(ffmpegPath as string, ["-v", "error", "-i", noisyWav, "-c:a", "aac", m4a]);
		const result = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: m4a,
			level: "light",
			cacheDir,
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		expect(result.path.endsWith(".mic.m4a")).toBe(true);
		// AAC priming must not shift the copy: same decoded length (to one AAC frame) and the
		// speech still lines up with the clean voice.
		const original = decode(m4a);
		const cleaned = decode(result.path);
		expect(Math.abs(cleaned.length - original.length)).toBeLessThanOrEqual(1024);
		expect(rmsDb(cleaned, 2.2, 2.8, reference)).toBeLessThan(
			rmsDb(original, 2.2, 2.8, reference),
		);
	});

	it("cleans a recording's own mic track into a stand-in that starts at the video's zero", async () => {
		// A native take without system audio: the mic is the MP4's only audio, and its first
		// sample comes a little after the first frame (200 ms here).
		const video = join(directory, "recording-1.mp4");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			"color=c=black:s=64x64:r=30:d=6.4",
			"-itsoffset",
			"0.2",
			"-i",
			noisyWav,
			"-map",
			"0:v",
			"-map",
			"1:a",
			"-c:v",
			"libx264",
			"-c:a",
			"aac",
			video,
		]);
		const originalHash = createHash("sha256").update(readFileSync(video)).digest("hex");
		const result = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: video,
			level: "balanced",
			cacheDir,
			recordingTrack: true,
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		// Named to replace the video's own track (routed as "mixed"), never to play beside it.
		expect(result.path.endsWith(".recording.m4a")).toBe(true);
		expect(getSourceTrackIdFromPath(result.path)).toBe("mixed");
		expect(createHash("sha256").update(readFileSync(video)).digest("hex")).toBe(originalHash);

		const offset = Math.round(0.2 * RATE);
		const shiftedReference = new Float32Array(reference.length + offset);
		shiftedReference.set(reference, offset);
		// The raw track on the video's timeline, as the editor plays it.
		const raw = new Float32Array(
			(() => {
				const buffer = execFileSync(
					ffmpegPath as string,
					[
						"-v",
						"error",
						"-i",
						video,
						"-map",
						"0:a:0",
						"-af",
						"aresample=first_pts=0",
						"-ac",
						"1",
						"-ar",
						String(RATE),
						"-f",
						"f32le",
						"pipe:1",
					],
					{ maxBuffer: 64 * 1024 * 1024 },
				);
				return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length);
			})(),
		);
		const cleaned = decode(result.path);
		expect(Math.abs(cleaned.length - raw.length)).toBeLessThanOrEqual(1024);
		// The first 200 ms stay silent: the copy starts where the video starts.
		expect(rmsDb(cleaned, 0, 0.15)).toBeLessThan(-80);
		for (const [from, to] of [
			[1.4, 2.0],
			[3.4, 4.0],
		]) {
			expect(rmsDb(cleaned, from, to)).toBeLessThan(rmsDb(raw, from, to) - 15);
		}
		// Speech lines up with the voice at its place on the video's timeline.
		expect(rmsDb(cleaned, 2.4, 3.0, shiftedReference)).toBeLessThan(
			rmsDb(raw, 2.4, 3.0, shiftedReference),
		);
	});

	it("cleans a take that is mostly pauses (speech a quarter of the time)", async () => {
		const sparseClean = join(directory, "sparse-voice.wav");
		const sparse = join(directory, "sparse.mic.wav");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`aevalsrc=${VOICE.replace("gt(sin(PI*t)\\,0)", "lt(mod(t\\,4)\\,1)")}:s=${RATE}:d=8`,
			"-c:a",
			"pcm_f32le",
			sparseClean,
		]);
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-i",
			sparseClean,
			"-f",
			"lavfi",
			"-i",
			`anoisesrc=c=pink:a=0.01:d=8:r=${RATE}:seed=11`,
			"-filter_complex",
			"[0][1]amix=inputs=2:normalize=0",
			"-ac",
			"1",
			"-c:a",
			"pcm_f32le",
			sparse,
		]);
		const result = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: sparse,
			level: "balanced",
			cacheDir,
		});
		expect(result.status).toBe("ready");
		if (result.status !== "ready") return;
		const noisy = decode(sparse);
		const cleaned = decode(result.path);
		expect(rmsDb(cleaned, 2, 3.5)).toBeLessThan(rmsDb(noisy, 2, 3.5) - 15);
	});

	it("skips a track with no pause to learn the noise from", async () => {
		const tone = join(directory, "tone.mic.wav");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			`sine=f=440:r=${RATE}:d=3`,
			"-c:a",
			"pcm_s16le",
			tone,
		]);
		const result = await cleanMicTrack({
			ffmpegPath: ffmpegPath as string,
			sourcePath: tone,
			level: "strong",
			cacheDir,
		});
		expect(result).toEqual({ status: "skipped", reason: "no-noise-floor" });
	});
});

describe("voice cleanup cache pruning", () => {
	it("names copies by a truncated SHA-256 of the source fingerprint", () => {
		const input = {
			sourcePath: "/rec/take.mic.wav",
			size: 10,
			mtimeMs: 20,
			level: "strong" as const,
		};
		const name = basename(getVoiceCleanupCachePath("/cache", input));
		expect(name).toMatch(/^[0-9a-f]{24}\.mic\.wav$/);
		expect(name).toBe(basename(getVoiceCleanupCachePath("/cache", { ...input })));
		expect(name).not.toBe(basename(getVoiceCleanupCachePath("/cache", { ...input, size: 11 })));
	});

	it("ages out copies named by the former SHA-1 key", async () => {
		const cacheDir = mkdtempSync(join(tmpdir(), "framelo-voice-cleanup-prune-"));
		try {
			const kept = join(cacheDir, "0123456789abcdef01234567.mic.m4a");
			const formerKey = join(cacheDir, "89abcdef0123456789abcdef.recording.m4a");
			for (const file of [kept, formerKey]) writeFileSync(file, "x");
			const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
			utimesSync(formerKey, fortyDaysAgo, fortyDaysAgo);

			await pruneVoiceCleanupCache(cacheDir, kept);

			expect(existsSync(kept)).toBe(true);
			expect(existsSync(formerKey)).toBe(false);
		} finally {
			rmSync(cacheDir, { recursive: true, force: true });
		}
	});

	it("drops partial files left by a crashed job after a day and keeps live ones", async () => {
		const cacheDir = mkdtempSync(join(tmpdir(), "framelo-voice-cleanup-prune-"));
		try {
			const kept = join(cacheDir, "aaaa.mic.m4a");
			const stalePartial = join(cacheDir, "bbbb.partial-1-2.mic.m4a");
			const livePartial = join(cacheDir, "cccc.partial-3-4.mic.wav");
			const staleRecordingPartial = join(cacheDir, "dddd.partial-5-6.recording.m4a");
			const files = [kept, stalePartial, livePartial, staleRecordingPartial];
			for (const file of files) writeFileSync(file, "x");
			const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
			utimesSync(stalePartial, twoDaysAgo, twoDaysAgo);
			utimesSync(staleRecordingPartial, twoDaysAgo, twoDaysAgo);

			await pruneVoiceCleanupCache(cacheDir, kept);

			expect(existsSync(kept)).toBe(true);
			expect(existsSync(stalePartial)).toBe(false);
			expect(existsSync(staleRecordingPartial)).toBe(false);
			expect(existsSync(livePartial)).toBe(true);
		} finally {
			rmSync(cacheDir, { recursive: true, force: true });
		}
	});

	it("keeps the 24 newest cleaned copies and never counts partial files", async () => {
		const cacheDir = mkdtempSync(join(tmpdir(), "framelo-voice-cleanup-prune-"));
		try {
			const now = Date.now();
			// Copies of mic sidecars and of recordings' own mic tracks share the limit.
			const files = Array.from({ length: 26 }, (_, index) => {
				const kind = index % 2 === 0 ? "mic" : "recording";
				const file = join(cacheDir, `${String(index).padStart(4, "0")}.${kind}.m4a`);
				writeFileSync(file, "x");
				const time = new Date(now - index * 60_000);
				utimesSync(file, time, time);
				return file;
			});
			// Fresh partials of running jobs sort first; they must not push out finished copies.
			for (let index = 0; index < 3; index += 1) {
				writeFileSync(join(cacheDir, `p${index}.partial-1-${index}.mic.m4a`), "x");
			}

			await pruneVoiceCleanupCache(cacheDir, files[0]);

			expect(files.slice(0, 24).every((file) => existsSync(file))).toBe(true);
			expect(files.slice(24).some((file) => existsSync(file))).toBe(false);
		} finally {
			rmSync(cacheDir, { recursive: true, force: true });
		}
	});
});
