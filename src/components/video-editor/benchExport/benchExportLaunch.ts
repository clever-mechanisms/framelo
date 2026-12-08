import { type GifFrameRate, isGifFrameRate } from "@/lib/exporter/gifExport";
import {
	type ExportBackendPreference,
	type ExportEncodingMode,
	type ExportQuality,
	type ExportRenderBackend,
	type ExportVideoCodec,
	isValidMp4FrameRate,
} from "@/lib/exporter/types";
import type { ExportOverrides } from "../export/exportOverrides";

/** The recording a bench launch opens when it names no project, with its camera look. */
export interface BenchExportRecording {
	inputPath: string | null;
	webcamInputPath: string | null;
	webcamShadow?: number;
	webcamSize?: number;
}

/** What the editor opens for a bench launch: the project file, else the recording. */
export type BenchExportSource = { projectPath: string } | BenchExportRecording;

/**
 * A benchmark launch: the main process forwards the bench harness's `FRAMELO_SMOKE_EXPORT_*`
 * variables as `bench*` URL parameters (`electron/benchExportLaunch.ts`). The editor opens the
 * source, exports it once ready, writes `<outputPath>.report.json` and closes.
 */
export interface BenchExportLaunch {
	source: BenchExportSource;
	/** Its export settings; the report goes next to their `outputPath`. */
	exportOverrides: ExportOverrides;
	/** Exports a GIF at this frame rate (720p) instead of an MP4. */
	gifFrameRate?: GifFrameRate;
}

function parseOneOf<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
	return allowed.find((option) => option === value);
}

function parsePositiveInteger(value: string | null): number | undefined {
	if (value === null) return undefined;
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseNonNegativeNumber(value: string | null): number | undefined {
	if (value === null) return undefined;
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseInteger(value: string | null): number {
	return value === null ? Number.NaN : Number.parseInt(value, 10);
}

const QUALITIES: readonly ExportQuality[] = ["medium", "good", "high", "source"];
const ENCODING_MODES: readonly ExportEncodingMode[] = ["fast", "balanced", "quality"];
const VIDEO_CODECS: readonly ExportVideoCodec[] = ["h264", "hevc"];
const RENDER_BACKENDS: readonly ExportRenderBackend[] = ["webgl", "webgpu"];
const BACKEND_PREFERENCES: readonly ExportBackendPreference[] = ["auto", "webcodecs", "native"];

/** "breeze" is the native encoder's old name; older bench scripts may still pass it. */
function parseBackendPreference(value: string | null): ExportBackendPreference | undefined {
	return parseOneOf(value === "breeze" ? "native" : value, BACKEND_PREFERENCES);
}

function readExportOverrides(params: URLSearchParams): ExportOverrides {
	const frameRate = parseInteger(params.get("benchFps"));
	// Without an explicit backend the bench picks the native encoder or WebCodecs.
	const fallbackBackend = params.get("benchUseNativeExport") === "1" ? "native" : "webcodecs";
	return {
		quality: parseOneOf(params.get("benchQuality"), QUALITIES),
		encodingMode: parseOneOf(params.get("benchEncodingMode"), ENCODING_MODES),
		frameRate: isValidMp4FrameRate(frameRate) ? frameRate : undefined,
		videoCodec: parseOneOf(params.get("benchVideoCodec"), VIDEO_CODECS),
		backendPreference:
			parseBackendPreference(params.get("benchBackendPreference")) ?? fallbackBackend,
		shadowIntensity: parseNonNegativeNumber(params.get("benchShadowIntensity")),
		renderBackend: parseOneOf(params.get("benchRenderBackend"), RENDER_BACKENDS),
		maxEncodeQueue: parsePositiveInteger(params.get("benchMaxEncodeQueue")),
		maxDecodeQueue: parsePositiveInteger(params.get("benchMaxDecodeQueue")),
		maxPendingFrames: parsePositiveInteger(params.get("benchMaxPendingFrames")),
		outputPath: params.get("benchOutput"),
	};
}

function readSource(params: URLSearchParams): BenchExportSource {
	const projectPath = params.get("benchProject");
	if (projectPath) return { projectPath };
	return {
		inputPath: params.get("benchInput"),
		webcamInputPath: params.get("benchWebcamInput"),
		webcamShadow: parseNonNegativeNumber(params.get("benchWebcamShadow")),
		webcamSize: parseNonNegativeNumber(params.get("benchWebcamSize")),
	};
}

/** The bench launch the editor URL describes, or null for every other launch. */
export function readBenchExportLaunch(search: string): BenchExportLaunch | null {
	const params = new URLSearchParams(search);
	if (params.get("benchExport") !== "1") return null;
	const gifFrameRate = parseInteger(params.get("benchGifFps"));
	return {
		source: readSource(params),
		exportOverrides: readExportOverrides(params),
		gifFrameRate: isGifFrameRate(gifFrameRate) ? gifFrameRate : undefined,
	};
}
