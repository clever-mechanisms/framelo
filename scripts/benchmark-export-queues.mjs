// Benchmarks export queue limits: exports a fixture (or FRAMELO_BENCH_EXPORT_INPUT) through the
// built app's smoke export for each variant and backend, then prints timing tables.
// Settings come from FRAMELO_BENCH_EXPORT_* variables (scripts/benchmark/config.mjs).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import { readBenchmarkConfig } from "./benchmark/config.mjs";
import { prepareInputVideo, prepareWebcamInputVideo } from "./benchmark/fixtures.mjs";
import {
	LOG_PREFIX,
	printConfigJson,
	printRequestedConfigTable,
	printResults,
} from "./benchmark/report.mjs";
import { ensureAppIsRunnable, runBenchmarkRequest } from "./benchmark/runner.mjs";

function inputExtension(providedPath) {
	return (providedPath && path.extname(providedPath)) || ".mp4";
}

async function main() {
	const config = readBenchmarkConfig(process.env);
	if (typeof ffmpegStatic !== "string" || ffmpegStatic.length === 0) {
		throw new Error("ffmpeg-static is unavailable for this platform");
	}
	await ensureAppIsRunnable();

	const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-export-queue-bench-"));
	const inputPath = path.join(tempDir, `input${inputExtension(config.providedInputPath)}`);
	const webcamInputPath = config.useWebcamOverlay
		? path.join(tempDir, `webcam${inputExtension(config.providedWebcamInputPath)}`)
		: null;

	try {
		printConfigJson(config);
		printRequestedConfigTable(config);

		await prepareInputVideo(config, ffmpegStatic, inputPath);
		if (webcamInputPath) {
			await prepareWebcamInputVideo(config, ffmpegStatic, webcamInputPath);
		}

		const context = { config, ffmpegPath: ffmpegStatic, inputPath, webcamInputPath };
		const benchmarkResults = [];
		for (const benchmarkRequest of config.requests) {
			benchmarkResults.push(await runBenchmarkRequest(context, benchmarkRequest));
		}

		printResults(config, benchmarkResults);
	} finally {
		if (config.keepTempArtifacts) {
			console.log(`${LOG_PREFIX} Preserved temp artifacts: ${tempDir}`);
		} else {
			await fs.rm(tempDir, { recursive: true, force: true });
		}
	}
}

try {
	await main();
} catch (error) {
	console.error(`${LOG_PREFIX} ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
}
