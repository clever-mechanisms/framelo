import type { ExportHardwareInfo } from "../../../../shared/ipc/types";
import type { DecodedVideoInfo } from "../streamingDecoder";
import type { ExportConfig } from "../types";
import type { ExportMetricsRecorder } from "./exportMetricsRecorder";

const VIDEO_DECODE_FAILURE_PATTERN = /VideoDecoder failure|VIDEO_DECODE|VIDEO_CODEC/i;

/** The runtime and hardware an export ran on, for error reports. */
export interface ExportRuntimeDiagnostics {
	appVersion?: string;
	userAgent?: string;
	logicalProcessors?: number;
	deviceMemoryGb?: number;
	hardware?: ExportHardwareInfo;
}

/** What an export error report describes besides the error itself. */
export interface ExportFailureContext {
	config: Pick<
		ExportConfig,
		| "backendPreference"
		| "width"
		| "height"
		| "frameRate"
		| "bitrate"
		| "encodingMode"
		| "maxDecodeQueue"
		| "maxPendingFrames"
		| "maxEncodeQueue"
	>;
	runtimeDiagnostics: ExportRuntimeDiagnostics;
	sourceVideoInfo: DecodedVideoInfo | null;
	metrics: ExportMetricsRecorder;
	mediaSourceRetryAttempted: boolean;
	/** Why the native path was unavailable or failed, if it was. */
	lastNativeExportError: string | null;
	nowMs: number;
}

function readNavigatorDiagnostics(diagnostics: ExportRuntimeDiagnostics): void {
	const navigatorWithMemory = navigator as Navigator & { deviceMemory?: number };
	if (navigator.userAgent) diagnostics.userAgent = navigator.userAgent;
	if (navigator.hardwareConcurrency > 0) {
		diagnostics.logicalProcessors = navigator.hardwareConcurrency;
	}
	if (
		typeof navigatorWithMemory.deviceMemory === "number" &&
		navigatorWithMemory.deviceMemory > 0
	) {
		diagnostics.deviceMemoryGb = navigatorWithMemory.deviceMemory;
	}
}

export async function collectExportRuntimeDiagnostics(): Promise<ExportRuntimeDiagnostics> {
	const diagnostics: ExportRuntimeDiagnostics = {};
	if (typeof navigator !== "undefined") {
		readNavigatorDiagnostics(diagnostics);
	}

	try {
		if (
			typeof window !== "undefined" &&
			typeof window.electronAPI?.getAppVersion === "function"
		) {
			diagnostics.appVersion = await window.electronAPI.getAppVersion();
		}
	} catch {
		// Environment diagnostics must never prevent an export attempt.
	}

	try {
		if (
			typeof window !== "undefined" &&
			typeof window.electronAPI?.getExportHardwareInfo === "function"
		) {
			const result = await window.electronAPI.getExportHardwareInfo();
			if (result.success && result.hardware) {
				diagnostics.hardware = result.hardware;
			}
		}
	} catch {
		// Environment diagnostics must never prevent an export attempt.
	}

	return diagnostics;
}

function describeGpu(gpu: ExportHardwareInfo["gpus"][number], index: number): string {
	const details: string[] = [];
	if (gpu.vendor && !gpu.name.toLowerCase().includes(gpu.vendor.toLowerCase())) {
		details.push(`vendor=${gpu.vendor}`);
	}
	if (gpu.active === true) details.push("active");
	else if (gpu.active === false) details.push("inactive");
	const detailSuffix = details.length ? `; ${details.join("; ")}` : "";
	return `GPU ${index + 1}: ${gpu.name}${detailSuffix}`;
}

function describeGpuFeatures(features: ExportHardwareInfo["gpuFeatures"]): string[] {
	const parts: string[] = [];
	if (features.videoDecode) parts.push(`video decode=${features.videoDecode}`);
	if (features.videoEncode) parts.push(`video encode=${features.videoEncode}`);
	if (features.webgl) parts.push(`WebGL=${features.webgl}`);
	if (features.webgpu) parts.push(`WebGPU=${features.webgpu}`);
	return parts;
}

function describeExportHardware(hardware: ExportHardwareInfo): string[] {
	const machineModel = hardware.machineModel ? `; model=${hardware.machineModel}` : "";
	const lines = [
		`System: ${hardware.platform} ${hardware.release} (${hardware.arch})${machineModel}`,
		`CPU: ${hardware.cpuModel ?? "Unknown"}; ${hardware.logicalProcessors} logical processors`,
		`Memory: ${hardware.totalMemoryGb} GB`,
	];
	for (const [index, gpu] of hardware.gpus.entries()) {
		lines.push(describeGpu(gpu, index));
	}
	const gpuFeatures = describeGpuFeatures(hardware.gpuFeatures);
	if (gpuFeatures.length > 0) {
		lines.push(`GPU acceleration: ${gpuFeatures.join("; ")}`);
	}
	return lines;
}

function describeSourceVideo(info: DecodedVideoInfo): string[] {
	const sampleRate = info.audioSampleRate ? ` @ ${info.audioSampleRate} Hz` : "";
	return [
		`Source: ${info.codec} ${info.width}x${info.height} @ ${info.frameRate.toFixed(3)} FPS; ${info.duration.toFixed(3)}s`,
		info.hasAudio
			? `Source audio: ${info.audioCodec ?? "unknown codec"}${sampleRate}`
			: "Source audio: none",
	];
}

function describeHardwareCapacity(diagnostics: ExportRuntimeDiagnostics): string | null {
	const { logicalProcessors, deviceMemoryGb } = diagnostics;
	const parts: string[] = [];
	if (logicalProcessors) parts.push(`${logicalProcessors} logical processors`);
	if (deviceMemoryGb) parts.push(`${deviceMemoryGb} GB device memory`);
	return parts.length > 0 ? `Hardware capacity: ${parts.join("; ")}` : null;
}

/** App version, runtime and hardware lines of an export error. */
function describeRuntimeDiagnostics(diagnostics: ExportRuntimeDiagnostics): string[] {
	const { appVersion, userAgent, hardware } = diagnostics;
	const lines: string[] = [];
	if (appVersion) {
		lines.push(`Framelo version: ${appVersion}`);
	}
	if (userAgent) {
		lines.push(`Runtime: ${userAgent}`);
	}
	if (hardware) {
		lines.push(...describeExportHardware(hardware));
	} else {
		const capacity = describeHardwareCapacity(diagnostics);
		if (capacity) lines.push(capacity);
	}
	return lines;
}

function describeProgressAtFailure(context: ExportFailureContext): string {
	const { metrics, config } = context;
	const elapsedSeconds = Math.max(0, (context.nowMs - metrics.totalExportStartTimeMs) / 1000);
	const expectedFrames = Math.ceil(metrics.effectiveDurationSec * config.frameRate);
	let progressSuffix = "";
	if (expectedFrames > 0) {
		const percent = Math.min(100, (metrics.processedFrameCount / expectedFrames) * 100);
		progressSuffix = `/${expectedFrames} (${percent.toFixed(1)}%)`;
	}
	return `Progress at failure: ${metrics.processedFrameCount}${progressSuffix} rendered frames after ${elapsedSeconds.toFixed(2)}s`;
}

function describeEncoderPath(metrics: ExportMetricsRecorder): string | null {
	let encodePath: string;
	if (metrics.encodeBackend === "ffmpeg") {
		encodePath = "native encoder";
	} else if (metrics.encodeBackend === "webcodecs") {
		encodePath = "WebCodecs";
	} else {
		return null;
	}
	const encoderName = metrics.encoderName ? ` (${metrics.encoderName})` : "";
	return `Encoder path: ${encodePath}${encoderName}`;
}

/** Source, progress and pipeline lines of an export error. */
function describeExportState(context: ExportFailureContext): string[] {
	const { metrics, config } = context;
	const lines: string[] = [];
	if (context.sourceVideoInfo) {
		lines.push(...describeSourceVideo(context.sourceVideoInfo));
	}

	if (metrics.totalExportStartTimeMs > 0) {
		lines.push(describeProgressAtFailure(context));
	}

	if (context.mediaSourceRetryAttempted) {
		lines.push("Media source retry: attempted with a fresh source");
	}

	if (metrics.renderBackend) {
		lines.push(`Renderer: ${metrics.renderBackend}`);
	}

	const encoderPath = describeEncoderPath(metrics);
	if (encoderPath) {
		lines.push(encoderPath);
	}

	const profile = metrics.backpressureProfile;
	if (profile) {
		lines.push(
			`Pipeline tuning: ${profile.name}; decode queue=${config.maxDecodeQueue ?? profile.maxDecodeQueue}; pending frames=${config.maxPendingFrames ?? profile.maxPendingFrames}; encode queue=${config.maxEncodeQueue ?? profile.maxEncodeQueue}`,
		);
	}
	return lines;
}

function getExportErrorGuidance(
	message: string,
	isVideoDecodeFailure: boolean,
	lastNativeExportError: string | null,
): string[] {
	const guidance = new Set<string>();

	if (isVideoDecodeFailure) {
		if (message.includes("VIDEO_DECODE_RECOVERY_FAILED")) {
			guidance.add(
				"The default decoder and software retry both failed. Compare their source times below; failure near the same point suggests a source/codec issue but does not prove corruption.",
			);
		}
		guidance.add(
			"The input video decoder failed before Framelo could finish rendering the source frames.",
		);
		guidance.add(
			"If only this recording fails, remux or convert it to a standard H.264 MP4; the source may contain a damaged or unsupported frame.",
		);
		guidance.add(
			"If every recording fails, update the GPU/media driver. Lowering export FPS does not change the input stream that must be decoded.",
		);
	} else {
		guidance.add(
			"The available encoder path depends on WebCodecs support and the bundled FFmpeg encoders.",
		);
	}

	if (/even output dimensions/i.test(message)) {
		guidance.add(
			"Use an export size with even width and height. Switching quality presets usually fixes this automatically.",
		);
	}

	if (
		/not supported on this system|H\.264 encoding|encoder path .* is not supported|Video encoding/i.test(
			message,
		)
	) {
		guidance.add("Try Good or Medium quality to reduce output resolution and bitrate.");
		guidance.add("Update GPU and media drivers so system H.264 encoding paths are available.");
	}

	if (lastNativeExportError) {
		guidance.add(
			"Check that the packaged FFmpeg build includes a compatible native encoder path for macOS, plus libx264 as a software fallback.",
		);
	}

	if (!isVideoDecodeFailure) {
		guidance.add(
			"Exports use WebCodecs or the native encoder (VideoToolbox/libx264), depending on the output profile.",
		);
	}

	return [...guidance];
}

/** The user-facing report for a failed MP4 export: reason, context and suggestions. */
export function buildExportFailureMessage(error: unknown, context: ExportFailureContext): string {
	const { config, lastNativeExportError } = context;
	const message = error instanceof Error ? error.message : String(error);
	const failureCode = /\[([A-Z][A-Z0-9_]+)\]/.exec(message)?.[1];
	const isVideoDecodeFailure = VIDEO_DECODE_FAILURE_PATTERN.test(message);
	const lines = [
		"Export failed.",
		...(failureCode ? [`Failure code: ${failureCode}`] : []),
		...(isVideoDecodeFailure ? ["Failure stage: Input video decoding"] : []),
		`Reason: ${message}`,
		"Platform: macOS",
		`Requested backend mode: ${config.backendPreference ?? "auto"}`,
		`Output: ${config.width}x${config.height} @ ${config.frameRate} FPS; ${(config.bitrate / 1_000_000).toFixed(2)} Mbps; mode=${config.encodingMode ?? "default"}`,
		...describeRuntimeDiagnostics(context.runtimeDiagnostics),
		...describeExportState(context),
	];

	if (lastNativeExportError && !message.includes(lastNativeExportError)) {
		lines.push(`Native encoder fallback: ${lastNativeExportError}`);
	}

	// Every failure gets at least the decoder or encoder-path suggestion.
	const guidance = getExportErrorGuidance(message, isVideoDecodeFailure, lastNativeExportError);
	lines.push("Suggested actions:", ...guidance.map((item) => `- ${item}`));

	return lines.join("\n");
}
