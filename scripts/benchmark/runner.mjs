// Runs the built app's smoke export once per variant and run, and collects the results.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { inspectOutput } from "./fixtures.mjs";
import { LOG_PREFIX } from "./report.mjs";
import { summarizeSmokeProgress, summarizeVariantRuns } from "./stats.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Throws unless the Electron binary and the built app (`vite build`) are present. */
export async function ensureAppIsRunnable() {
	if (typeof electron !== "string" || electron.length === 0) {
		throw new Error("The Electron binary is unavailable in this workspace");
	}
	await fs.access(path.join(REPO_ROOT, "dist-electron", "main.cjs"));
	await fs.access(path.join(REPO_ROOT, "dist", "index.html"));
}

async function readSmokeExportReport(outputPath) {
	const reportPath = `${outputPath}.report.json`;

	try {
		const reportContent = await fs.readFile(reportPath, "utf8");
		return {
			reportPath,
			report: JSON.parse(reportContent),
		};
	} catch {
		return null;
	}
}

/** Variant queue limits forwarded to the smoke export when the variant sets them. */
const VARIANT_QUEUE_LIMIT_ENV = [
	["maxEncodeQueue", "FRAMELO_SMOKE_EXPORT_MAX_ENCODE_QUEUE"],
	["maxDecodeQueue", "FRAMELO_SMOKE_EXPORT_MAX_DECODE_QUEUE"],
	["maxPendingFrames", "FRAMELO_SMOKE_EXPORT_MAX_PENDING_FRAMES"],
];

/** Environment for one smoke-export run; settings left unset keep the inherited value. */
function buildSmokeExportEnv(
	config,
	{ inputPath, outputPath, webcamInputPath, benchmarkRequest, variant },
) {
	const env = {
		...process.env,
		FRAMELO_SMOKE_EXPORT: "1",
		FRAMELO_SMOKE_EXPORT_INPUT: inputPath,
		FRAMELO_SMOKE_EXPORT_OUTPUT: outputPath,
	};
	if (config.useNativeExport) {
		env.FRAMELO_SMOKE_EXPORT_USE_NATIVE = "1";
	}
	if (config.exportEncodingMode) {
		env.FRAMELO_SMOKE_EXPORT_ENCODING_MODE = config.exportEncodingMode;
	}
	if (config.exportQuality) {
		env.FRAMELO_SMOKE_EXPORT_QUALITY = config.exportQuality;
	}
	if (config.exportShadowIntensity !== null) {
		env.FRAMELO_SMOKE_EXPORT_SHADOW_INTENSITY = String(config.exportShadowIntensity);
	}
	if (webcamInputPath) {
		env.FRAMELO_SMOKE_EXPORT_WEBCAM_INPUT = webcamInputPath;
	}
	if (config.webcamShadowIntensity !== null) {
		env.FRAMELO_SMOKE_EXPORT_WEBCAM_SHADOW = String(config.webcamShadowIntensity);
	}
	if (config.webcamSize !== null) {
		env.FRAMELO_SMOKE_EXPORT_WEBCAM_SIZE = String(config.webcamSize);
	}
	if (benchmarkRequest.backend) {
		env.FRAMELO_SMOKE_EXPORT_BACKEND = benchmarkRequest.backend;
	}
	if (config.exportRenderBackend) {
		env.FRAMELO_SMOKE_EXPORT_RENDER_BACKEND = config.exportRenderBackend;
	}
	for (const [variantKey, envName] of VARIANT_QUEUE_LIMIT_ENV) {
		if (typeof variant[variantKey] === "number") {
			env[envName] = String(variant[variantKey]);
		}
	}
	return env;
}

/** Starts the app in smoke-export mode, echoing its output with a run label; resolves on exit. */
async function runSmokeExport(env, runLabel, timeoutMs) {
	const child = spawn(electron, [REPO_ROOT], {
		cwd: REPO_ROOT,
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});

	let combinedOutput = "";
	child.stdout.on("data", (chunk) => {
		const text = chunk.toString();
		combinedOutput += text;
		process.stdout.write(`[${runLabel}] ${text}`);
	});
	child.stderr.on("data", (chunk) => {
		const text = chunk.toString();
		combinedOutput += text;
		process.stderr.write(`[${runLabel}] ${text}`);
	});

	const timeout = setTimeout(() => {
		child.kill("SIGKILL");
	}, timeoutMs);

	const [exitCode, signal] = await once(child, "close");
	clearTimeout(timeout);
	return { exitCode, signal, combinedOutput };
}

/** The exported file's stats; throws (with the smoke report) when it is missing or empty. */
async function statOutputFile(outputPath, runName, smokeExportReport) {
	const reportSuffix = smokeExportReport ? `\n${JSON.stringify(smokeExportReport.report)}` : "";
	let outputStats;
	try {
		outputStats = await fs.stat(outputPath);
	} catch (error) {
		throw new Error(
			`${runName} did not produce an output file: ${error instanceof Error ? error.message : String(error)}${reportSuffix}`,
		);
	}
	if (outputStats.size <= 0) {
		throw new Error(`${runName} produced an empty output file${reportSuffix}`);
	}
	return outputStats;
}

async function runVariant(context, benchmarkRequest, variant, runIndex) {
	const { config, ffmpegPath, inputPath, webcamInputPath } = context;
	const outputPath = path.join(
		path.dirname(inputPath),
		`${benchmarkRequest.slug}-${variant.name}-${runIndex + 1}-${Date.now()}.mp4`,
	);
	const startedAt = performance.now();
	const runName = `${variant.name} run ${runIndex + 1}`;
	const env = buildSmokeExportEnv(config, {
		inputPath,
		outputPath,
		webcamInputPath,
		benchmarkRequest,
		variant,
	});
	const { exitCode, signal, combinedOutput } = await runSmokeExport(
		env,
		`${benchmarkRequest.label}/${variant.name}#${runIndex + 1}`,
		config.timeoutMs,
	);

	if (exitCode !== 0) {
		const signalText = signal ? ` (signal ${signal})` : "";
		throw new Error(
			`${runName} failed with code ${exitCode ?? "unknown"}${signalText}\n${combinedOutput.trim()}`,
		);
	}

	const smokeExportReport = await readSmokeExportReport(outputPath);
	const outputStats = await statOutputFile(outputPath, runName, smokeExportReport);

	const elapsedMs = Math.round(performance.now() - startedAt);
	const outputDuration = await inspectOutput(ffmpegPath, outputPath);

	return {
		elapsedMs,
		outputPath,
		sizeBytes: outputStats.size,
		outputDuration,
		webcamEnabled: !!webcamInputPath,
		smokeExportReport: smokeExportReport?.report ?? null,
		smokeProgressSummary: summarizeSmokeProgress(smokeExportReport?.report?.progressSamples),
	};
}

/**
 * Runs every variant `runsPerVariant` times for one requested backend.
 * `context` is `{ config, ffmpegPath, inputPath, webcamInputPath }`.
 */
export async function runBenchmarkRequest(context, benchmarkRequest) {
	const { config } = context;
	const summaries = [];
	for (const variant of config.variants) {
		const runs = [];
		for (let index = 0; index < config.runsPerVariant; index += 1) {
			console.log(
				`${LOG_PREFIX} Running ${benchmarkRequest.label}/${variant.name} (${index + 1}/${config.runsPerVariant}) with encode=${variant.maxEncodeQueue ?? "auto"} decode=${variant.maxDecodeQueue ?? "auto"} pending=${variant.maxPendingFrames ?? "auto"}`,
			);
			runs.push(await runVariant(context, benchmarkRequest, variant, index));
		}

		const runSummary = summarizeVariantRuns(runs);
		summaries.push({
			variant,
			runs,
			...runSummary,
			webcamEnabled: config.useWebcamOverlay,
		});
	}

	return {
		request: benchmarkRequest,
		summaries,
	};
}
