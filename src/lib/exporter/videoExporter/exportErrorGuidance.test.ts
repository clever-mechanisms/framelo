import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExportHardwareInfo } from "../../../../shared/ipc/types";
import {
	buildExportFailureMessage,
	collectExportRuntimeDiagnostics,
	type ExportFailureContext,
	type ExportRuntimeDiagnostics,
} from "./exportErrorGuidance";
import { ExportMetricsRecorder } from "./exportMetricsRecorder";

const DECODER_FAILED =
	"- The input video decoder failed before Framelo could finish rendering the source frames.";
const RECOVERY_FAILED =
	"- The default decoder and software retry both failed. Compare their source times below; failure near the same point suggests a source/codec issue but does not prove corruption.";
const ENCODER_PATH =
	"- The available encoder path depends on WebCodecs support and the bundled FFmpeg encoders.";
const MACOS_PATHS =
	"- Exports use WebCodecs or the native encoder (VideoToolbox/libx264), depending on the output profile.";
const LOWER_QUALITY = "- Try Good or Medium quality to reduce output resolution and bitrate.";
const EVEN_SIZE =
	"- Use an export size with even width and height. Switching quality presets usually fixes this automatically.";
const PACKAGED_FFMPEG =
	"- Check that the packaged FFmpeg build includes a compatible native encoder path for macOS, plus libx264 as a software fallback.";

function context(
	overrides: Partial<Omit<ExportFailureContext, "metrics">> = {},
	metrics: Partial<ExportMetricsRecorder> = {},
): ExportFailureContext {
	return {
		config: { width: 1920, height: 1080, frameRate: 60, bitrate: 12_000_000 },
		runtimeDiagnostics: {},
		sourceVideoInfo: null,
		metrics: Object.assign(new ExportMetricsRecorder(), metrics),
		mediaSourceRetryAttempted: false,
		lastNativeExportError: null,
		nowMs: 0,
		...overrides,
	};
}

function reportLines(
	error: unknown,
	overrides?: Partial<Omit<ExportFailureContext, "metrics">>,
	metrics?: Partial<ExportMetricsRecorder>,
) {
	return buildExportFailureMessage(error, context(overrides, metrics)).split("\n");
}

function suggestions(lines: string[]) {
	return lines.slice(lines.indexOf("Suggested actions:") + 1);
}

const HARDWARE: ExportHardwareInfo = {
	platform: "darwin",
	release: "25.0.0",
	arch: "arm64",
	cpuModel: null,
	logicalProcessors: 10,
	totalMemoryGb: 16,
	machineModel: null,
	gpus: [
		{ name: "Apple M2", vendor: "Apple", active: true },
		{ name: "Radeon Pro 5500M", vendor: "AMD", active: false },
		{ name: "Display adapter", vendor: null, active: null },
	],
	gpuFeatures: { videoDecode: null, videoEncode: null, webgl: null, webgpu: null },
};

describe("buildExportFailureMessage", () => {
	it("reports a plain failure with its output settings and the encoder-path suggestions", () => {
		expect(reportLines(new Error("Muxer closed"))).toEqual([
			"Export failed.",
			"Reason: Muxer closed",
			"Platform: macOS",
			"Requested backend mode: auto",
			"Output: 1920x1080 @ 60 FPS; 12.00 Mbps; mode=default",
			"Suggested actions:",
			ENCODER_PATH,
			MACOS_PATHS,
		]);
	});

	it("reports a thrown non-Error as its text, with the requested backend and mode", () => {
		const lines = reportLines("worker crashed", {
			config: {
				width: 1280,
				height: 720,
				frameRate: 30,
				bitrate: 5_500_000,
				backendPreference: "webcodecs",
				encodingMode: "quality",
			},
		});
		expect(lines).toContain("Reason: worker crashed");
		expect(lines).toContain("Requested backend mode: webcodecs");
		expect(lines).toContain("Output: 1280x720 @ 30 FPS; 5.50 Mbps; mode=quality");
	});

	it.each([
		["[NATIVE_ENCODER_FAILED] encoder exited", "Failure code: NATIVE_ENCODER_FAILED"],
		["[E2BIG] spawn failed", "Failure code: E2BIG"],
		["[lowercase] is not a code", undefined],
		["[_LEADING] is not a code", undefined],
	])("pulls the failure code out of %j", (message, codeLine) => {
		const codeLines = reportLines(new Error(message)).filter((line) =>
			line.startsWith("Failure code:"),
		);
		expect(codeLines).toEqual(codeLine ? [codeLine] : []);
	});

	it.each([
		"VideoDecoder failure: EncodingError",
		"[VIDEO_DECODE_ENCODING_ERROR] bad frame",
		"[VIDEO_CODEC_UNSUPPORTED] hevc",
		"videodecoder FAILURE in lower case",
	])("treats %j as an input decoding failure", (message) => {
		const lines = reportLines(new Error(message));
		expect(lines).toContain("Failure stage: Input video decoding");
		expect(suggestions(lines)).toEqual([
			DECODER_FAILED,
			"- If only this recording fails, remux or convert it to a standard H.264 MP4; the source may contain a damaged or unsupported frame.",
			"- If every recording fails, update the GPU/media driver. Lowering export FPS does not change the input stream that must be decoded.",
		]);
	});

	it("leads with the software-retry note when decoder recovery also failed", () => {
		const lines = reportLines(
			new Error("[VIDEO_DECODE_RECOVERY_FAILED] retry failed at 12.4s"),
		);
		expect(suggestions(lines).slice(0, 2)).toEqual([RECOVERY_FAILED, DECODER_FAILED]);
	});

	it("asks for an even export size when the encoder rejects odd dimensions", () => {
		expect(
			suggestions(reportLines(new Error("H.264 requires even output dimensions: 1201x675"))),
		).toContain(EVEN_SIZE);
	});

	it.each([
		"The selected codec is not supported on this system",
		"H.264 encoding failed to start",
		"encoder path h264_videotoolbox is not supported",
		"Video encoding stalled",
	])("suggests lower quality and driver updates for %j", (message) => {
		expect(suggestions(reportLines(new Error(message)))).toEqual([
			ENCODER_PATH,
			LOWER_QUALITY,
			"- Update GPU and media drivers so system H.264 encoding paths are available.",
			MACOS_PATHS,
		]);
	});

	it("adds the native encoder fallback reason and the packaged FFmpeg check", () => {
		const lines = reportLines(new Error("WebCodecs encoder closed"), {
			lastNativeExportError: "ffmpeg exited with code 1",
		});
		expect(lines).toContain("Native encoder fallback: ffmpeg exited with code 1");
		expect(suggestions(lines)).toEqual([ENCODER_PATH, PACKAGED_FFMPEG, MACOS_PATHS]);
	});

	it("does not repeat the native encoder reason when the message already has it", () => {
		const lines = reportLines(new Error("Native export failed: ffmpeg exited with code 1"), {
			lastNativeExportError: "ffmpeg exited with code 1",
		});
		expect(lines.some((line) => line.startsWith("Native encoder fallback:"))).toBe(false);
		expect(suggestions(lines)).toContain(PACKAGED_FFMPEG);
	});

	describe("runtime lines", () => {
		it.each<[ExportRuntimeDiagnostics, string[]]>([
			[
				{
					appVersion: "1.5.0",
					userAgent: "Electron/43",
					logicalProcessors: 8,
					deviceMemoryGb: 16,
				},
				[
					"Framelo version: 1.5.0",
					"Runtime: Electron/43",
					"Hardware capacity: 8 logical processors; 16 GB device memory",
				],
			],
			[{ logicalProcessors: 8 }, ["Hardware capacity: 8 logical processors"]],
			[{ deviceMemoryGb: 4 }, ["Hardware capacity: 4 GB device memory"]],
			[{}, []],
		])("lists what is known of %o", (runtimeDiagnostics, expected) => {
			const lines = reportLines(new Error("x"), { runtimeDiagnostics });
			expect(lines.slice(5, lines.indexOf("Suggested actions:"))).toEqual(expected);
		});

		it("prefers the main-process hardware report over navigator capacity", () => {
			const lines = reportLines(new Error("x"), {
				runtimeDiagnostics: { logicalProcessors: 8, hardware: HARDWARE },
			});
			expect(lines.slice(5, lines.indexOf("Suggested actions:"))).toEqual([
				"System: darwin 25.0.0 (arm64)",
				"CPU: Unknown; 10 logical processors",
				"Memory: 16 GB",
				"GPU 1: Apple M2; active",
				"GPU 2: Radeon Pro 5500M; vendor=AMD; inactive",
				"GPU 3: Display adapter",
			]);
		});

		it("names the machine model and CPU when known", () => {
			const lines = reportLines(new Error("x"), {
				runtimeDiagnostics: {
					hardware: { ...HARDWARE, machineModel: "Mac14,2", cpuModel: "Apple M2" },
				},
			});
			expect(lines).toContain("System: darwin 25.0.0 (arm64); model=Mac14,2");
			expect(lines).toContain("CPU: Apple M2; 10 logical processors");
		});

		it.each<[ExportHardwareInfo["gpuFeatures"], string]>([
			[
				{ videoDecode: null, videoEncode: "enabled", webgl: null, webgpu: "disabled_off" },
				"GPU acceleration: video encode=enabled; WebGPU=disabled_off",
			],
			[
				{ videoDecode: "enabled", videoEncode: null, webgl: "enabled", webgpu: null },
				"GPU acceleration: video decode=enabled; WebGL=enabled",
			],
		])("lists the GPU features that are reported (%o)", (gpuFeatures, expected) => {
			const lines = reportLines(new Error("x"), {
				runtimeDiagnostics: { hardware: { ...HARDWARE, gpuFeatures } },
			});
			expect(lines).toContain(expected);
		});
	});

	describe("export state lines", () => {
		it.each([
			[
				{ hasAudio: true, audioCodec: "aac", audioSampleRate: 48_000 },
				"Source audio: aac @ 48000 Hz",
			],
			[{ hasAudio: true }, "Source audio: unknown codec"],
			[{ hasAudio: false, audioCodec: "aac" }, "Source audio: none"],
		])("describes the source audio of %o", (audio, expected) => {
			const lines = reportLines(new Error("x"), {
				sourceVideoInfo: {
					codec: "hevc",
					width: 3024,
					height: 1964,
					frameRate: 59.94,
					duration: 12.5,
					...audio,
				},
			});
			expect(lines).toContain("Source: hevc 3024x1964 @ 59.940 FPS; 12.500s");
			expect(lines).toContain(expected);
		});

		it.each([
			[{ processedFrameCount: 90, effectiveDurationSec: 3 }, "90/180 (50.0%)"],
			[{ processedFrameCount: 200, effectiveDurationSec: 3 }, "200/180 (100.0%)"],
			[{ processedFrameCount: 12, effectiveDurationSec: 0 }, "12"],
		])("reports progress at failure for %o", (progress, expected) => {
			const lines = reportLines(
				new Error("x"),
				{ nowMs: 6_500 },
				{ totalExportStartTimeMs: 1_000, ...progress },
			);
			expect(lines).toContain(`Progress at failure: ${expected} rendered frames after 5.50s`);
		});

		it("never reports negative elapsed time, and nothing before the export started", () => {
			expect(
				reportLines(new Error("x"), { nowMs: 500 }, { totalExportStartTimeMs: 1_000 }),
			).toContain("Progress at failure: 0 rendered frames after 0.00s");
			expect(
				reportLines(new Error("x"), { nowMs: 500 }).some((line) =>
					line.startsWith("Progress at failure"),
				),
			).toBe(false);
		});

		it.each<[Partial<ExportMetricsRecorder>, string | undefined]>([
			[
				{ encodeBackend: "ffmpeg", encoderName: "h264_videotoolbox" },
				"Encoder path: native encoder (h264_videotoolbox)",
			],
			[{ encodeBackend: "webcodecs" }, "Encoder path: WebCodecs"],
			[{ encodeBackend: null, encoderName: "avc1" }, undefined],
		])("names the encoder path for %o", (metrics, expected) => {
			const line = reportLines(new Error("x"), {}, metrics).find((entry) =>
				entry.startsWith("Encoder path:"),
			);
			expect(line).toBe(expected);
		});

		it.each([
			[{ maxPendingFrames: 4 }, "decode queue=8; pending frames=4; encode queue=32"],
			[
				{ maxDecodeQueue: 2, maxEncodeQueue: 6 },
				"decode queue=2; pending frames=16; encode queue=6",
			],
		])("lists the retry, renderer and pipeline tuning, config %o overriding the profile", (queues, expected) => {
			const lines = reportLines(
				new Error("x"),
				{
					mediaSourceRetryAttempted: true,
					config: {
						width: 1920,
						height: 1080,
						frameRate: 60,
						bitrate: 12_000_000,
						...queues,
					},
				},
				{
					renderBackend: "webgpu",
					backpressureProfile: {
						name: "balanced",
						maxDecodeQueue: 8,
						maxPendingFrames: 16,
						maxEncodeQueue: 32,
						maxInFlightNativeWrites: 4,
					},
				},
			);
			expect(lines).toContain("Media source retry: attempted with a fresh source");
			expect(lines).toContain("Renderer: webgpu");
			expect(lines).toContain(`Pipeline tuning: balanced; ${expected}`);
		});
	});
});

describe("collectExportRuntimeDiagnostics", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubElectronApi(api: Record<string, unknown> | undefined) {
		vi.stubGlobal("window", api ? { electronAPI: api } : {});
	}

	it("reads the navigator and asks the main process for version and hardware", async () => {
		vi.stubGlobal("navigator", {
			userAgent: "Electron/43",
			hardwareConcurrency: 12,
			deviceMemory: 8,
		});
		stubElectronApi({
			getAppVersion: async () => "1.5.0",
			getExportHardwareInfo: async () => ({ success: true, hardware: HARDWARE }),
		});

		await expect(collectExportRuntimeDiagnostics()).resolves.toEqual({
			userAgent: "Electron/43",
			logicalProcessors: 12,
			deviceMemoryGb: 8,
			appVersion: "1.5.0",
			hardware: HARDWARE,
		});
	});

	it("skips navigator values that are empty or unknown", async () => {
		vi.stubGlobal("navigator", { userAgent: "", hardwareConcurrency: 0, deviceMemory: 0 });
		stubElectronApi(undefined);
		await expect(collectExportRuntimeDiagnostics()).resolves.toEqual({});
	});

	it("works without a navigator or window", async () => {
		vi.stubGlobal("navigator", undefined);
		vi.stubGlobal("window", undefined);
		await expect(collectExportRuntimeDiagnostics()).resolves.toEqual({});
	});

	it("never fails the export when the main process cannot answer", async () => {
		vi.stubGlobal("navigator", undefined);
		stubElectronApi({
			getAppVersion: async () => {
				throw new Error("ipc closed");
			},
			getExportHardwareInfo: async () => {
				throw new Error("ipc closed");
			},
		});
		await expect(collectExportRuntimeDiagnostics()).resolves.toEqual({});
	});

	it("leaves the hardware out when the main process could not read it", async () => {
		vi.stubGlobal("navigator", undefined);
		stubElectronApi({
			getAppVersion: async () => "1.5.0",
			getExportHardwareInfo: async () => ({ success: false, error: "no gpu info" }),
		});
		await expect(collectExportRuntimeDiagnostics()).resolves.toEqual({ appVersion: "1.5.0" });
	});
});
