// ffmpeg work for the export queue benchmark: input fixtures and checking an exported file.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { LOG_PREFIX } from "./report.mjs";

const execFileAsync = promisify(execFile);

async function createFixtureVideo(
	ffmpegPath,
	targetPath,
	{ durationSeconds, fixtureWidth, fixtureHeight, frameRate, includeAudio = true, videoFilter },
) {
	const filter =
		videoFilter ?? `testsrc2=size=${fixtureWidth}x${fixtureHeight}:rate=${frameRate}`;
	const args = ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", filter];

	if (includeAudio) {
		args.push(
			"-f",
			"lavfi",
			"-i",
			"sine=frequency=880:sample_rate=48000",
			"-c:a",
			"aac",
			"-b:a",
			"128k",
		);
	} else {
		args.push("-an");
	}

	args.push(
		"-t",
		String(durationSeconds),
		"-c:v",
		"libx264",
		"-preset",
		"veryfast",
		"-pix_fmt",
		"yuv420p",
		"-movflags",
		"+faststart",
		targetPath,
	);

	await execFileAsync(ffmpegPath, args, {
		timeout: 60_000,
		maxBuffer: 20 * 1024 * 1024,
	});
}

function parseDurationSeconds(ffmpegOutput) {
	const match = ffmpegOutput.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
	if (!match) {
		return null;
	}

	return (
		Number.parseInt(match[1], 10) * 3600 +
		Number.parseInt(match[2], 10) * 60 +
		Number.parseFloat(match[3])
	);
}

/** The duration (s) ffmpeg reads from an exported file, or null when it cannot. */
export async function inspectOutput(ffmpegPath, targetPath) {
	try {
		const { stderr } = await execFileAsync(
			ffmpegPath,
			["-hide_banner", "-i", targetPath, "-f", "null", "-"],
			{
				timeout: 30_000,
				maxBuffer: 20 * 1024 * 1024,
			},
		);
		return parseDurationSeconds(stderr);
	} catch (error) {
		return parseDurationSeconds(String(error?.stderr ?? ""));
	}
}

/** Copies the provided input video to `inputPath`, or generates a test pattern with audio. */
export async function prepareInputVideo(config, ffmpegPath, inputPath) {
	if (config.providedInputPath) {
		console.log(`${LOG_PREFIX} Using provided input video: ${config.providedInputPath}`);
		await fs.copyFile(config.providedInputPath, inputPath);
		return;
	}
	console.log(`${LOG_PREFIX} Generating fixture video: ${inputPath}`);
	await createFixtureVideo(ffmpegPath, inputPath, {
		durationSeconds: config.durationSeconds,
		fixtureWidth: config.width,
		fixtureHeight: config.height,
		frameRate: config.frameRate,
	});
}

/** Copies the provided webcam video to `webcamInputPath`, or generates a silent test pattern. */
export async function prepareWebcamInputVideo(config, ffmpegPath, webcamInputPath) {
	if (config.providedWebcamInputPath) {
		console.log(`${LOG_PREFIX} Using provided webcam video: ${config.providedWebcamInputPath}`);
		await fs.copyFile(config.providedWebcamInputPath, webcamInputPath);
		return;
	}
	console.log(`${LOG_PREFIX} Generating webcam fixture video: ${webcamInputPath}`);
	await createFixtureVideo(ffmpegPath, webcamInputPath, {
		durationSeconds: config.durationSeconds,
		includeAudio: false,
		videoFilter: `testsrc=size=${config.webcamWidth}x${config.webcamHeight}:rate=${config.frameRate}`,
	});
}
