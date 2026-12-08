// Reads the export queue benchmark's settings from FRAMELO_BENCH_EXPORT_* variables.

const BACKEND_SWEEP = ["auto", "webcodecs", "native"];
/** "breeze" is the native encoder's old name; older bench scripts still pass it. */
const BACKEND_ALIASES = { breeze: "native" };

const VARIANT_PRESETS = {
	adaptive: { name: "adaptive" },
	baseline: { name: "baseline", maxEncodeQueue: 120, maxDecodeQueue: 10, maxPendingFrames: 24 },
	tuned: { name: "tuned", maxEncodeQueue: 240, maxDecodeQueue: 12, maxPendingFrames: 32 },
};

function parsePositiveInteger(rawValue, label) {
	const parsed = Number.parseInt(rawValue, 10);
	if (!Number.isInteger(parsed) || parsed <= 0) {
		throw new Error(`${label} must be a positive integer`);
	}

	return parsed;
}

function parseEvenInteger(rawValue, label) {
	const parsed = parsePositiveInteger(rawValue, label);
	if (parsed % 2 !== 0) {
		throw new Error(`${label} must be even`);
	}

	return parsed;
}

function parseExportBackend(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	const backend = BACKEND_ALIASES[rawValue] ?? rawValue;
	if (BACKEND_SWEEP.includes(backend)) {
		return backend;
	}

	throw new Error("FRAMELO_BENCH_EXPORT_BACKEND must be 'auto', 'webcodecs', or 'native'");
}

function parseRenderBackend(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	if (rawValue === "webgl" || rawValue === "webgpu") {
		return rawValue;
	}

	throw new Error("FRAMELO_BENCH_EXPORT_RENDER_BACKEND must be 'webgl' or 'webgpu'");
}

function parseExportBackendList(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	if (rawValue === "all") {
		return [...BACKEND_SWEEP];
	}

	const values = rawValue
		.split(",")
		.map((value) => value.trim())
		.filter((value) => value.length > 0)
		.map((value) => parseExportBackend(value))
		.filter((value) => value !== null);

	if (values.length === 0) {
		throw new Error(
			"FRAMELO_BENCH_EXPORT_BACKENDS must include at least one of: auto, webcodecs, native",
		);
	}

	return [...new Set(values)];
}

function parseBenchmarkVariantList(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	const values = rawValue
		.split(",")
		.map((value) => value.trim())
		.filter((value) => value.length > 0);

	if (values.length === 0) {
		throw new Error(
			"FRAMELO_BENCH_EXPORT_VARIANTS must include at least one of: adaptive, baseline, tuned",
		);
	}

	for (const value of values) {
		if (!(value in VARIANT_PRESETS)) {
			throw new Error(
				"FRAMELO_BENCH_EXPORT_VARIANTS must include only: adaptive, baseline, tuned",
			);
		}
	}

	return [...new Set(values)];
}

function parseExportEncodingMode(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	if (rawValue === "fast" || rawValue === "balanced" || rawValue === "quality") {
		return rawValue;
	}

	throw new Error("FRAMELO_BENCH_EXPORT_ENCODING_MODE must be 'fast', 'balanced', or 'quality'");
}

function parseExportQuality(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	if (
		rawValue === "medium" ||
		rawValue === "good" ||
		rawValue === "high" ||
		rawValue === "source"
	) {
		return rawValue;
	}

	throw new Error("FRAMELO_BENCH_EXPORT_QUALITY must be 'medium', 'good', 'high', or 'source'");
}

function parseExportShadowIntensity(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	const parsed = Number.parseFloat(rawValue);
	if (!Number.isFinite(parsed) || parsed < 0) {
		throw new Error("FRAMELO_BENCH_EXPORT_SHADOW_INTENSITY must be a non-negative number");
	}

	return parsed;
}

function parseExportWebcamSize(rawValue) {
	if (rawValue === null || rawValue === "") {
		return null;
	}

	const parsed = Number.parseFloat(rawValue);
	if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) {
		throw new Error("FRAMELO_BENCH_EXPORT_WEBCAM_SIZE must be a number between 0 and 100");
	}

	return parsed;
}

/** One benchmark pass per requested export backend, or a single pass on the app default. */
function buildBenchmarkRequests(exportBackendList, exportBackend) {
	if (exportBackendList) {
		return exportBackendList.map((backend) => ({
			backend,
			label: backend,
			slug: backend,
		}));
	}

	if (exportBackend) {
		return [
			{
				backend: exportBackend,
				label: exportBackend,
				slug: exportBackend,
			},
		];
	}

	return [
		{
			backend: null,
			label: "default",
			slug: "default",
		},
	];
}

/**
 * Parses the benchmark settings from `env`, throwing on the first invalid value. Unset
 * optional settings are null so the app's own default applies.
 */
export function readBenchmarkConfig(env) {
	const read = (name, fallback = null) => env[name] ?? fallback;
	const config = {
		width: parseEvenInteger(read("FRAMELO_BENCH_EXPORT_WIDTH", "1280"), "Width"),
		height: parseEvenInteger(read("FRAMELO_BENCH_EXPORT_HEIGHT", "720"), "Height"),
		frameRate: parsePositiveInteger(read("FRAMELO_BENCH_EXPORT_FPS", "60"), "Frame rate"),
		durationSeconds: parsePositiveInteger(
			read("FRAMELO_BENCH_EXPORT_DURATION", "15"),
			"Duration",
		),
		timeoutMs: parsePositiveInteger(
			read("FRAMELO_BENCH_EXPORT_TIMEOUT_MS", "180000"),
			"Timeout",
		),
		runsPerVariant: parsePositiveInteger(read("FRAMELO_BENCH_EXPORT_RUNS", "2"), "Runs"),
		useNativeExport: read("FRAMELO_BENCH_EXPORT_USE_NATIVE") === "1",
		useWebcamOverlay: read("FRAMELO_BENCH_EXPORT_ENABLE_WEBCAM") === "1",
		providedInputPath: read("FRAMELO_BENCH_EXPORT_INPUT"),
		providedWebcamInputPath: read("FRAMELO_BENCH_EXPORT_WEBCAM_INPUT"),
		keepTempArtifacts: read("FRAMELO_BENCH_EXPORT_KEEP_TEMP") === "1",
		exportEncodingMode: parseExportEncodingMode(read("FRAMELO_BENCH_EXPORT_ENCODING_MODE")),
		exportQuality: parseExportQuality(read("FRAMELO_BENCH_EXPORT_QUALITY")),
		exportShadowIntensity: parseExportShadowIntensity(
			read("FRAMELO_BENCH_EXPORT_SHADOW_INTENSITY"),
		),
		webcamWidth: parseEvenInteger(
			read("FRAMELO_BENCH_EXPORT_WEBCAM_WIDTH", "640"),
			"Webcam width",
		),
		webcamHeight: parseEvenInteger(
			read("FRAMELO_BENCH_EXPORT_WEBCAM_HEIGHT", "360"),
			"Webcam height",
		),
		webcamShadowIntensity: parseExportShadowIntensity(
			read("FRAMELO_BENCH_EXPORT_WEBCAM_SHADOW"),
		),
		webcamSize: parseExportWebcamSize(read("FRAMELO_BENCH_EXPORT_WEBCAM_SIZE")),
		exportBackend: parseExportBackend(read("FRAMELO_BENCH_EXPORT_BACKEND")),
		exportRenderBackend: parseRenderBackend(read("FRAMELO_BENCH_EXPORT_RENDER_BACKEND")),
	};
	const exportBackendList = parseExportBackendList(read("FRAMELO_BENCH_EXPORT_BACKENDS"));
	const variantNameList = parseBenchmarkVariantList(read("FRAMELO_BENCH_EXPORT_VARIANTS"));
	config.variants = variantNameList
		? variantNameList.map((variantName) => VARIANT_PRESETS[variantName])
		: [VARIANT_PRESETS.baseline, VARIANT_PRESETS.tuned];
	config.requests = buildBenchmarkRequests(exportBackendList, config.exportBackend);
	return config;
}
