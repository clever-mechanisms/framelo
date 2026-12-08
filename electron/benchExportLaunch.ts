import path from "node:path";
import { app } from "electron";

/**
 * The benchmark launch. the bench in `tools/perf` and `scripts/benchmark` start the app with
 * FRAMELO_SMOKE_EXPORT=1: it opens the editor on FRAMELO_SMOKE_EXPORT_PROJECT (or _INPUT),
 * exports it with the FRAMELO_SMOKE_EXPORT_* settings, writes `<_OUTPUT>.report.json` and
 * quits. This file is the only place that reads those variables; the editor gets them as
 * `bench*` URL parameters (`src/components/video-editor/benchExport/benchExportLaunch.ts`).
 */
type Env = NodeJS.ProcessEnv;

/**
 * Bench settings forwarded from the environment to the editor URL, in query order.
 * A `flag` entry is forwarded as "1" only when its variable is exactly "1".
 */
const BENCH_EXPORT_QUERY_ENV: readonly { param: string; env: string; flag?: true }[] = [
	{ param: "benchInput", env: "FRAMELO_SMOKE_EXPORT_INPUT" },
	{ param: "benchOutput", env: "FRAMELO_SMOKE_EXPORT_OUTPUT" },
	{ param: "benchUseNativeExport", env: "FRAMELO_SMOKE_EXPORT_USE_NATIVE", flag: true },
	{ param: "benchEncodingMode", env: "FRAMELO_SMOKE_EXPORT_ENCODING_MODE" },
	{ param: "benchShadowIntensity", env: "FRAMELO_SMOKE_EXPORT_SHADOW_INTENSITY" },
	{ param: "benchWebcamInput", env: "FRAMELO_SMOKE_EXPORT_WEBCAM_INPUT" },
	{ param: "benchWebcamShadow", env: "FRAMELO_SMOKE_EXPORT_WEBCAM_SHADOW" },
	{ param: "benchWebcamSize", env: "FRAMELO_SMOKE_EXPORT_WEBCAM_SIZE" },
	{ param: "benchBackendPreference", env: "FRAMELO_SMOKE_EXPORT_BACKEND" },
	{ param: "benchRenderBackend", env: "FRAMELO_SMOKE_EXPORT_RENDER_BACKEND" },
	{ param: "benchMaxEncodeQueue", env: "FRAMELO_SMOKE_EXPORT_MAX_ENCODE_QUEUE" },
	{ param: "benchMaxDecodeQueue", env: "FRAMELO_SMOKE_EXPORT_MAX_DECODE_QUEUE" },
	{ param: "benchMaxPendingFrames", env: "FRAMELO_SMOKE_EXPORT_MAX_PENDING_FRAMES" },
	{ param: "benchProject", env: "FRAMELO_SMOKE_EXPORT_PROJECT" },
	{ param: "benchQuality", env: "FRAMELO_SMOKE_EXPORT_QUALITY" },
	{ param: "benchFps", env: "FRAMELO_SMOKE_EXPORT_FPS" },
	{ param: "benchVideoCodec", env: "FRAMELO_SMOKE_EXPORT_VIDEO_CODEC" },
	{ param: "benchGifFps", env: "FRAMELO_SMOKE_EXPORT_GIF_FPS" },
];

export function isBenchExportLaunch(env: Env = process.env): boolean {
	return env.FRAMELO_SMOKE_EXPORT === "1";
}

/**
 * The only paths a renderer may name for an export write: a bench launch's
 * FRAMELO_SMOKE_EXPORT_OUTPUT and its `.report.json`. Returns the resolved path; null for
 * any other path and on every other launch, where exports go through the save dialog.
 */
export function benchExportWritablePath(requested: unknown, env: Env = process.env): string | null {
	const output = env.FRAMELO_SMOKE_EXPORT_OUTPUT;
	if (!isBenchExportLaunch(env) || !output || typeof requested !== "string" || !requested) {
		return null;
	}
	const resolvedOutput = path.resolve(output);
	const resolved = path.resolve(requested);
	return resolved === resolvedOutput || resolved === `${resolvedOutput}.report.json`
		? resolved
		: null;
}

/** The editor URL parameters of a bench launch; none for every other launch. */
export function benchExportEditorQuery(env: Env = process.env): Record<string, string> {
	if (!isBenchExportLaunch(env)) return {};
	const query: Record<string, string> = { benchExport: "1" };
	for (const { param, env: name, flag } of BENCH_EXPORT_QUERY_ENV) {
		const value = env[name];
		if (value && (!flag || value === "1")) {
			query[param] = value;
		}
	}
	return query;
}

/** Logs what the bench exports and the GPU it runs on, before the editor opens. */
export async function logBenchExportStart(env: Env = process.env): Promise<void> {
	try {
		console.log("[bench-export] GPU feature status", JSON.stringify(app.getGPUFeatureStatus()));
		console.log("[bench-export] GPU info", JSON.stringify(await app.getGPUInfo("basic")));
	} catch (error) {
		console.warn("[bench-export] Failed to read GPU diagnostics:", error);
	}
	const source =
		env.FRAMELO_SMOKE_EXPORT_PROJECT ?? env.FRAMELO_SMOKE_EXPORT_INPUT ?? "<missing input>";
	console.log(`[bench-export] Starting editor bench export for ${source}`);
}
