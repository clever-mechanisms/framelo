import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let root: string;

vi.mock("electron", () => ({ app: { getPath: () => root } }));

import { setCachedNativeVideoEncoder } from "../../ipcCore/state";
import { resolveNativeVideoEncoder } from "./nativeVideoEncoder";

/**
 * A stand-in for FFmpeg: lists `encoders`, and "encodes" the probe frame successfully unless
 * the encoder is in `failing`. Every run is logged so tests can count probes.
 */
async function fakeFfmpeg(encoders: string[], failing: string[] = []) {
	const ffmpegPath = path.join(root, `ffmpeg-${encoders.join("-")}-${failing.join("-")}`);
	const logPath = `${ffmpegPath}.log`;
	const listing = encoders.map((name) => ` V....D ${name}  ${name}`).join("\\n");
	const failures = failing.map((name) => `*${name}*) exit 1;;`).join(" ");
	await fs.writeFile(
		ffmpegPath,
		`#!/bin/sh
echo "$*" >> "${logPath}"
case "$*" in *-encoders*) printf '${listing}\\n'; exit 0;; esac
cat > /dev/null
case "$*" in ${failures} *) exit 0;; esac
`,
		{ mode: 0o755 },
	);
	const runs = async () => (await fs.readFile(logPath, "utf8")).trim().split("\n");
	return { ffmpegPath, runs };
}

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-native-encoder-"));
	setCachedNativeVideoEncoder(null);
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
	setCachedNativeVideoEncoder(null);
	await fs.rm(root, { recursive: true, force: true });
});

describe("resolveNativeVideoEncoder", () => {
	it("prefers VideoToolbox and reuses the result for the same FFmpeg and mode", async () => {
		const { ffmpegPath, runs } = await fakeFfmpeg(["libx264", "h264_videotoolbox"]);

		await expect(resolveNativeVideoEncoder(ffmpegPath, "balanced")).resolves.toBe(
			"h264_videotoolbox",
		);
		await expect(resolveNativeVideoEncoder(ffmpegPath, "balanced")).resolves.toBe(
			"h264_videotoolbox",
		);
		expect(await runs()).toHaveLength(2);
	});

	it("falls back to libx264 when the VideoToolbox probe fails", async () => {
		const { ffmpegPath } = await fakeFfmpeg(
			["h264_videotoolbox", "libx264"],
			["h264_videotoolbox"],
		);

		await expect(resolveNativeVideoEncoder(ffmpegPath, "fast")).resolves.toBe("libx264");
	});

	it("probes again for another encoding mode", async () => {
		const { ffmpegPath, runs } = await fakeFfmpeg(["libx264"]);

		await resolveNativeVideoEncoder(ffmpegPath, "fast");
		await resolveNativeVideoEncoder(ffmpegPath, "quality");

		expect(await runs()).toHaveLength(4);
	});

	it("fails when no preferred encoder works", async () => {
		const { ffmpegPath } = await fakeFfmpeg(["libx265", "libx264"], ["libx264"]);

		await expect(resolveNativeVideoEncoder(ffmpegPath, "balanced")).rejects.toThrow(
			"No usable FFmpeg encoder",
		);
	});
});
