import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeAudioPeaks } from "./audioPeaks";

const ffmpegPath = (() => {
	try {
		const resolved = createRequire(import.meta.url)("ffmpeg-static");
		return typeof resolved === "string" && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
})();

describe.skipIf(!ffmpegPath)("computeAudioPeaks", () => {
	let directory: string;
	beforeAll(() => {
		directory = mkdtempSync(join(tmpdir(), "framelo-audio-peaks-"));
	});
	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	it("streams per-millisecond peaks and the duration of the first audio track", async () => {
		const file = join(directory, "tone.mp4");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			"testsrc2=s=64x64:d=1:r=10",
			"-f",
			"lavfi",
			"-i",
			"aevalsrc=0.5*sin(2*PI*440*t):d=1:s=48000",
			"-c:v",
			"libx264",
			"-c:a",
			"aac",
			"-shortest",
			file,
		]);

		const result = await computeAudioPeaks(ffmpegPath as string, file);

		expect(result).not.toBeNull();
		expect(result?.durationMs).toBeGreaterThan(900);
		expect(result?.durationMs).toBeLessThan(1100);
		expect(
			Math.abs((result?.peaks.length ?? 0) - (result?.durationMs ?? 0)),
		).toBeLessThanOrEqual(1);
		const loudest = Math.max(...(result?.peaks ?? []));
		expect(loudest).toBeGreaterThan(0.3);
		expect(loudest).toBeLessThan(0.7);
	});

	it("returns null for a recording without audio", async () => {
		const file = join(directory, "silent.mp4");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			"testsrc2=s=64x64:d=0.5:r=10",
			"-c:v",
			"libx264",
			file,
		]);

		await expect(computeAudioPeaks(ffmpegPath as string, file)).resolves.toBeNull();
	});
});
