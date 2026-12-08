import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GIF_PALETTE_PASS_WEIGHT, transcodeMp4ToGif } from "./gifTranscode";

const ffmpegPath = (() => {
	try {
		const resolved = createRequire(import.meta.url)("ffmpeg-static");
		return typeof resolved === "string" && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
})();

describe.skipIf(!ffmpegPath)("transcodeMp4ToGif with the bundled FFmpeg", () => {
	let directory: string;
	beforeAll(() => {
		directory = mkdtempSync(join(tmpdir(), "framelo-gif-"));
	});
	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	it("writes a looping GIF with the MP4's size at the requested frame rate", async () => {
		const input = join(directory, "in.mp4");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-y",
			"-f",
			"lavfi",
			"-i",
			"testsrc2=size=160x90:rate=30:duration=1",
			"-f",
			"lavfi",
			"-i",
			"sine=duration=1",
			"-shortest",
			"-pix_fmt",
			"yuv420p",
			input,
		]);
		const output = join(directory, "out.gif");
		const progress: number[] = [];
		const paletteProgress: number[] = [];
		let pass = 0;
		await transcodeMp4ToGif({
			ffmpegPath: ffmpegPath as string,
			inputPath: input,
			palettePath: join(directory, "palette.png"),
			outputPath: output,
			frameRate: 10,
			durationSec: 1,
			spawnProcess: (command, args) => {
				pass += 1;
				return spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
			},
			onProgress: (value) => {
				progress.push(value);
				if (pass === 1) paletteProgress.push(value);
			},
		});

		const gif = readFileSync(output);
		expect(gif.subarray(0, 6).toString("latin1")).toBe("GIF89a");
		expect(gif.readUInt16LE(6)).toBe(160);
		expect(gif.readUInt16LE(8)).toBe(90);
		// NETSCAPE2.0 application extension with loop count 0 (forever).
		const netscape = gif.indexOf("NETSCAPE2.0", 0, "latin1");
		expect(netscape).toBeGreaterThan(0);
		expect(gif.readUInt16LE(netscape + 13)).toBe(0);
		// 1 s at 10 fps: ten graphic control extensions, each 10 cs long.
		const delays: number[] = [];
		for (let i = gif.indexOf(Buffer.from([0x21, 0xf9, 0x04])); i >= 0; ) {
			delays.push(gif.readUInt16LE(i + 4));
			i = gif.indexOf(Buffer.from([0x21, 0xf9, 0x04]), i + 1);
		}
		expect(delays).toHaveLength(10);
		expect(delays.every((delay) => delay === 10)).toBe(true);
		expect(progress.at(-1)).toBe(1);
		// The palette pass reports how far it got before the encode pass takes over (it used
		// to sit at 0 until palettegen emitted its single frame at the end of the clip).
		// FFmpeg 6 reports the last frame's PTS (0.9 s -> 0.27); FFmpeg 7+ adds frame duration
		// (1.0 s -> GIF_PALETTE_PASS_WEIGHT), so accept up to the full palette weight on pass 1.
		expect(
			paletteProgress.some((value) => value > 0.2 && value <= GIF_PALETTE_PASS_WEIGHT),
		).toBe(true);
		expect(progress).toEqual([...progress].sort((a, b) => a - b));
	});
});
