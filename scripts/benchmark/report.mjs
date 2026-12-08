// Console output for the export queue benchmark: the config, JSON summaries and tables.
import { calculateDelta } from "./stats.mjs";

export const LOG_PREFIX = "[benchmark-export-queues]";

function formatTableCell(value) {
	if (Array.isArray(value)) {
		return value.length > 0 ? value.join(", ") : "-";
	}

	if (value === null || value === undefined || value === "") {
		return "-";
	}

	return String(value).replaceAll(/\s+/g, " ").trim();
}

function printTable(title, columns, rows) {
	if (!Array.isArray(rows) || rows.length === 0) {
		return;
	}

	const formattedRows = rows.map((row) =>
		columns.map((column) => formatTableCell(column.getValue(row))),
	);
	const widths = columns.map((column, columnIndex) => {
		const headerWidth = column.header.length;
		const rowWidth = Math.max(...formattedRows.map((row) => row[columnIndex].length));
		return Math.max(headerWidth, rowWidth);
	});
	const divider = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`;

	console.log(`${LOG_PREFIX} ${title}`);
	console.log(
		`| ${columns
			.map((column, columnIndex) => column.header.padEnd(widths[columnIndex]))
			.join(" | ")} |`,
	);
	console.log(divider);
	for (const row of formattedRows) {
		console.log(
			`| ${row.map((value, columnIndex) => value.padEnd(widths[columnIndex])).join(" | ")} |`,
		);
	}
}

function formatMs(value) {
	return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)} ms` : "-";
}

function formatDeltaMs(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return "-";
	}

	const roundedValue = Math.round(value);
	return `${roundedValue > 0 ? "+" : ""}${roundedValue} ms`;
}

function formatPercent(value) {
	return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)}%` : "-";
}

function formatSeconds(value) {
	return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(2)} s` : "-";
}

function formatMegabytes(value) {
	return typeof value === "number" && Number.isFinite(value)
		? `${(value / (1024 * 1024)).toFixed(2)} MB`
		: "-";
}

function formatBoolean(value) {
	return value ? "Yes" : "No";
}

export function printConfigJson(config) {
	console.log(`${LOG_PREFIX} Config`);
	console.log(
		JSON.stringify({
			width: config.width,
			height: config.height,
			frameRate: config.frameRate,
			durationSeconds: config.durationSeconds,
			timeoutMs: config.timeoutMs,
			runsPerVariant: config.runsPerVariant,
			requestedBackend: config.exportBackend,
			requestedBackends: config.requests.map((request) => request.label),
			requestedRenderBackend: config.exportRenderBackend,
			backendSweepEnabled: config.requests.length > 1,
			requestedEncodingMode: config.exportEncodingMode,
			requestedQuality: config.exportQuality,
			requestedShadowIntensity: config.exportShadowIntensity,
			webcamEnabled: config.useWebcamOverlay,
			providedInput: config.providedInputPath,
			providedWebcamInput: config.providedWebcamInputPath,
			keepTempArtifacts: config.keepTempArtifacts,
			requestedWebcamShadowIntensity: config.webcamShadowIntensity,
			requestedWebcamSize: config.webcamSize,
		}),
	);
}

function buildRequestedConfigRows(config) {
	const rows = [
		{ key: "Width", value: config.width },
		{ key: "Height", value: config.height },
		{ key: "Frame rate", value: `${config.frameRate} FPS` },
		{ key: "Duration", value: `${config.durationSeconds} s` },
		{ key: "Timeout", value: formatMs(config.timeoutMs) },
		{ key: "Runs per variant", value: config.runsPerVariant },
		{ key: "Requested backends", value: config.requests.map((request) => request.label) },
		{ key: "Render backend", value: config.exportRenderBackend ?? "default" },
		{ key: "Backend sweep", value: formatBoolean(config.requests.length > 1) },
		{ key: "Encoding mode", value: config.exportEncodingMode ?? "default" },
		{ key: "Quality", value: config.exportQuality ?? "default" },
		{ key: "Shadow intensity", value: config.exportShadowIntensity ?? "default" },
		{ key: "Webcam enabled", value: formatBoolean(config.useWebcamOverlay) },
		{ key: "Experimental native override", value: formatBoolean(config.useNativeExport) },
	];

	if (config.useWebcamOverlay) {
		rows.push(
			{ key: "Webcam width", value: config.webcamWidth },
			{ key: "Webcam height", value: config.webcamHeight },
			{ key: "Webcam shadow", value: config.webcamShadowIntensity ?? "default" },
			{ key: "Webcam size", value: config.webcamSize ?? "default" },
		);
	}

	return rows;
}

export function printRequestedConfigTable(config) {
	printTable(
		"Requested config",
		[
			{ header: "Setting", getValue: (row) => row.key },
			{ header: "Value", getValue: (row) => row.value },
		],
		buildRequestedConfigRows(config),
	);
}

function buildTimingTableRows(benchmarkResults) {
	return benchmarkResults.flatMap((result) =>
		result.summaries.map((summary) => ({
			backend: result.request.backend ?? "default",
			variant: summary.variant.name,
			averageElapsedMs: summary.averageElapsedMs,
			medianElapsedMs: summary.medianElapsedMs,
			averageSmokeElapsedMs: summary.averageSmokeElapsedMs,
			minElapsedMs: summary.minElapsedMs,
			maxElapsedMs: summary.maxElapsedMs,
			averageOutputDurationSeconds: summary.averageOutputDurationSeconds,
			averageSizeBytes: summary.averageSizeBytes,
			webcamEnabled: summary.webcamEnabled,
		})),
	);
}

function printTimingSummaryTable(benchmarkResults) {
	printTable(
		"Timing summary",
		[
			{ header: "Backend", getValue: (row) => row.backend },
			{ header: "Variant", getValue: (row) => row.variant },
			{ header: "Avg total", getValue: (row) => formatMs(row.averageElapsedMs) },
			{ header: "Median total", getValue: (row) => formatMs(row.medianElapsedMs) },
			{ header: "Avg export", getValue: (row) => formatMs(row.averageSmokeElapsedMs) },
			{ header: "Min", getValue: (row) => formatMs(row.minElapsedMs) },
			{ header: "Max", getValue: (row) => formatMs(row.maxElapsedMs) },
			{
				header: "Avg output",
				getValue: (row) => formatSeconds(row.averageOutputDurationSeconds),
			},
			{ header: "Avg size", getValue: (row) => formatMegabytes(row.averageSizeBytes) },
			{ header: "Webcam", getValue: (row) => formatBoolean(row.webcamEnabled) },
		],
		buildTimingTableRows(benchmarkResults),
	);
}

function buildBackendDetailTableRows(benchmarkResults) {
	return benchmarkResults.flatMap((result) =>
		result.summaries.map((summary) => ({
			backend: result.request.backend ?? "default",
			variant: summary.variant.name,
			encodeQueue: summary.variant.maxEncodeQueue,
			decodeQueue: summary.variant.maxDecodeQueue,
			pendingFrames: summary.variant.maxPendingFrames,
			observedRenderBackends: summary.observedRenderBackends,
			observedEncodeBackends: summary.observedEncodeBackends,
			observedEncoders: summary.observedEncoders,
		})),
	);
}

function printBackendDetailTable(benchmarkResults) {
	printTable(
		"Observed backends",
		[
			{ header: "Backend", getValue: (row) => row.backend },
			{ header: "Variant", getValue: (row) => row.variant },
			{ header: "Encode Q", getValue: (row) => row.encodeQueue },
			{ header: "Decode Q", getValue: (row) => row.decodeQueue },
			{ header: "Pending", getValue: (row) => row.pendingFrames },
			{ header: "Render", getValue: (row) => row.observedRenderBackends },
			{ header: "Encode", getValue: (row) => row.observedEncodeBackends },
			{ header: "Encoder", getValue: (row) => row.observedEncoders },
		],
		buildBackendDetailTableRows(benchmarkResults),
	);
}

function buildDeltaTableRows(benchmarkResults) {
	return benchmarkResults
		.map((result) => {
			const baseline = result.summaries.find(
				(summary) => summary.variant.name === "baseline",
			);
			const tuned = result.summaries.find((summary) => summary.variant.name === "tuned");
			if (!baseline || !tuned) {
				return null;
			}

			const averageDelta = calculateDelta(baseline.averageElapsedMs, tuned.averageElapsedMs);
			const medianDelta = calculateDelta(baseline.medianElapsedMs, tuned.medianElapsedMs);
			const exportDelta = calculateDelta(
				baseline.averageSmokeElapsedMs,
				tuned.averageSmokeElapsedMs,
			);

			return {
				backend: result.request.backend ?? "default",
				averageDeltaMs: averageDelta.deltaMs,
				averageDeltaPercent: averageDelta.deltaPercent,
				medianDeltaMs: medianDelta.deltaMs,
				medianDeltaPercent: medianDelta.deltaPercent,
				exportDeltaMs: exportDelta.deltaMs,
				exportDeltaPercent: exportDelta.deltaPercent,
			};
		})
		.filter(Boolean);
}

function printDeltaTable(benchmarkResults) {
	printTable(
		"Tuned vs baseline",
		[
			{ header: "Backend", getValue: (row) => row.backend },
			{
				header: "Avg delta",
				getValue: (row) =>
					`${formatDeltaMs(row.averageDeltaMs)} (${formatPercent(row.averageDeltaPercent)})`,
			},
			{
				header: "Median delta",
				getValue: (row) =>
					`${formatDeltaMs(row.medianDeltaMs)} (${formatPercent(row.medianDeltaPercent)})`,
			},
			{
				header: "Export delta",
				getValue: (row) =>
					`${formatDeltaMs(row.exportDeltaMs)} (${formatPercent(row.exportDeltaPercent)})`,
			},
		],
		buildDeltaTableRows(benchmarkResults),
	);
}

function printSummaryJson(config, benchmarkResults) {
	console.log(`${LOG_PREFIX} Summary`);
	for (const result of benchmarkResults) {
		for (const summary of result.summaries) {
			console.log(
				JSON.stringify({
					requestedBackend: result.request.backend,
					name: summary.variant.name,
					webcamEnabled: config.useWebcamOverlay,
					webcamShadowIntensity: config.webcamShadowIntensity,
					webcamSize: config.webcamSize,
					maxEncodeQueue: summary.variant.maxEncodeQueue,
					maxDecodeQueue: summary.variant.maxDecodeQueue,
					maxPendingFrames: summary.variant.maxPendingFrames,
					averageElapsedMs: summary.averageElapsedMs,
					medianElapsedMs: summary.medianElapsedMs,
					minElapsedMs: summary.minElapsedMs,
					maxElapsedMs: summary.maxElapsedMs,
					averageSizeBytes: summary.averageSizeBytes,
					averageOutputDurationSeconds: summary.averageOutputDurationSeconds,
					averageSmokeElapsedMs: summary.averageSmokeElapsedMs,
					observedRenderBackends: summary.observedRenderBackends,
					observedEncodeBackends: summary.observedEncodeBackends,
					observedEncoders: summary.observedEncoders,
					runs: summary.runs.map((run) => ({
						elapsedMs: run.elapsedMs,
						sizeBytes: run.sizeBytes,
						outputDuration: run.outputDuration,
						smokeExportReport: run.smokeExportReport,
						smokeProgressSummary: run.smokeProgressSummary,
					})),
				}),
			);
		}
	}
}

function formatDeltaPercent(percent) {
	return typeof percent === "number" ? percent.toFixed(1) : "-";
}

function printTunedVsBaseline(benchmarkResults) {
	for (const result of benchmarkResults) {
		if (result.summaries.length < 2) {
			continue;
		}

		const baseline = result.summaries[0];
		const tuned = result.summaries[1];
		const { deltaMs, deltaPercent: percent } = calculateDelta(
			baseline.averageElapsedMs,
			tuned.averageElapsedMs,
		);
		const { deltaMs: medianDeltaMs, deltaPercent: medianPercent } = calculateDelta(
			baseline.medianElapsedMs,
			tuned.medianElapsedMs,
		);
		const backendLabel = result.request.backend ?? "default";
		console.log(
			`${LOG_PREFIX} ${backendLabel} tuned vs baseline: ${deltaMs}ms (${formatDeltaPercent(percent)}%)`,
		);
		console.log(
			`${LOG_PREFIX} ${backendLabel} tuned vs baseline (median): ${medianDeltaMs}ms (${formatDeltaPercent(medianPercent)}%)`,
		);
	}
}

/** Prints the JSON summary, the result tables and the tuned-vs-baseline lines. */
export function printResults(config, benchmarkResults) {
	printSummaryJson(config, benchmarkResults);
	printTimingSummaryTable(benchmarkResults);
	printBackendDetailTable(benchmarkResults);
	printDeltaTable(benchmarkResults);
	printTunedVsBaseline(benchmarkResults);
}
