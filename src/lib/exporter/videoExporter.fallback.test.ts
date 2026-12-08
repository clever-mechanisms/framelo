import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { normalizeSceneSettings } from "@/lib/scene/sceneSettings";
import { testRenderTimeline } from "@/lib/scene/testing/renderTimeline";
import type { ExportHardwareInfo } from "../../../shared/ipc/types";
import { CapacityWaiters } from "./capacityWaiters";
import type { VideoExporter as VideoExporterClass } from "./videoExporter";
import { buildExportFailureMessage } from "./videoExporter/exportErrorGuidance";
import { ExportMetricsRecorder } from "./videoExporter/exportMetricsRecorder";
import { NativeFfmpegSink } from "./videoExporter/nativeFfmpegSink";
import { ExportRunState } from "./videoExporter/videoExporterConfig";
import { WebCodecsSink } from "./videoExporter/webCodecsSink";

/** The native sink's chunk writer internals the write tests drive. */
type NativeChunkWriterInternals = {
	pendingChunks: Uint8Array[];
	pendingBytes: number;
	writePromises: Set<Promise<void>>;
	queue: (sessionId: string, chunk: Uint8Array) => void;
	flush: (sessionId: string) => void;
	track: (write: Promise<void>) => void;
	awaitOldest: () => Promise<void>;
};

/** The native sink's internals the write tests drive. */
type NativeSinkInternals = {
	encoder: unknown;
	sessionId: string | null;
	writer: NativeChunkWriterInternals;
	encoderError: Error | null;
	encode: (frameSource: unknown, t: number, d: number, i: number) => Promise<void>;
};

function createNativeSink(capacity = new CapacityWaiters()) {
	const sink = new NativeFfmpegSink(
		{} as never,
		new ExportRunState(),
		new ExportMetricsRecorder(),
		capacity,
	);
	return sink as unknown as NativeSinkInternals & NativeFfmpegSink;
}

/** Starts WebCodecs without probing a real encoder. */
function stubWebCodecsStart() {
	return vi.spyOn(WebCodecsSink.prototype, "start").mockResolvedValue(true);
}

const mocks = vi.hoisted(() => {
	const videoInfo = {
		width: 1920,
		height: 1080,
		duration: 1,
		streamDuration: 1,
		frameRate: 30,
		codec: "h264",
		hasAudio: false,
		audioCodec: null,
		audioSampleRate: null,
	};

	return {
		videoInfo,
		streamingDecoderDestroy: vi.fn(),
		streamingDecoderCancel: vi.fn(),
		streamingDecoderDecodeAll: vi.fn(async () => {}),
		streamingDecoderGetDemuxer: vi.fn(() => null),
		streamingDecoderGetEffectiveDuration: vi.fn(() => 0),
		streamingDecoderLoadMetadata: vi.fn(async () => videoInfo),
		frameRendererDestroy: vi.fn(),
		frameRendererGetBackend: vi.fn(() => "webgl"),
		frameRendererInitialize: vi.fn(async () => {}),
		muxerDestroy: vi.fn(),
		muxerFinalize: vi.fn(async () => ({
			mode: "buffer" as const,
			blob: new Blob([], { type: "video/mp4" }),
		})),
		muxerInitialize: vi.fn(async () => {}),
	};
});

vi.mock("./streamingDecoder", () => ({
	StreamingVideoDecoder: vi.fn().mockImplementation(function () {
		return {
			cancel: mocks.streamingDecoderCancel,
			decodeAll: mocks.streamingDecoderDecodeAll,
			destroy: mocks.streamingDecoderDestroy,
			getDemuxer: mocks.streamingDecoderGetDemuxer,
			getEffectiveDuration: mocks.streamingDecoderGetEffectiveDuration,
			loadMetadata: mocks.streamingDecoderLoadMetadata,
		};
	}),
}));

vi.mock("./frameRenderer", () => ({
	FrameRenderer: vi.fn().mockImplementation(function () {
		return {
			destroy: mocks.frameRendererDestroy,
			getRendererBackend: mocks.frameRendererGetBackend,
			initialize: mocks.frameRendererInitialize,
			renderFrame: vi.fn(async () => {}),
			getCanvas: vi.fn(() => ({})),
		};
	}),
}));

vi.mock("./muxer", () => ({
	VideoMuxer: vi.fn().mockImplementation(function () {
		return {
			destroy: mocks.muxerDestroy,
			finalize: mocks.muxerFinalize,
			initialize: mocks.muxerInitialize,
		};
	}),
}));

describe("VideoExporter native fallback routing", () => {
	let VideoExporter: typeof VideoExporterClass;

	beforeAll(async () => {
		({ VideoExporter } = await import("./videoExporter"));
	}, 30_000);

	afterEach(() => {
		vi.clearAllMocks();
		// Only the spies: restoring every mock would also drop the module mocks above.
		for (const method of [
			console.error,
			NativeFfmpegSink.prototype.start,
			NativeFfmpegSink.prototype.finishSession,
			WebCodecsSink.prototype.start,
			WebCodecsSink.prototype.encode,
		]) {
			if (vi.isMockFunction(method)) method.mockRestore();
		}
		vi.unstubAllGlobals();
	});

	it.each([
		{ configured: undefined, expected: "webgl" },
		{ configured: "webgpu" as const, expected: "webgpu" },
		{ configured: "webgl" as const, expected: "webgl" },
	])("uses $expected as the export render backend when configured backend is $configured", async ({
		configured,
		expected,
	}) => {
		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			timeline: testRenderTimeline(),
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			wallpaper: "#101010",
			padding: 0,
			borderRadius: 0,
			backgroundBlur: 0,
			shadowIntensity: 0,
			showShadow: false,
			cropRegion: { x: 0, y: 0, width: 1, height: 1 },
			backendPreference: "webcodecs",
			preferredRenderBackend: configured,
		} as never);
		stubWebCodecsStart();

		const result = await exporter.export();

		expect(result.success).toBe(true);
		const { FrameRenderer } = await import("./frameRenderer");
		expect(FrameRenderer).toHaveBeenCalledOnce();
		expect(FrameRenderer).toHaveBeenCalledWith(
			expect.objectContaining({ preferredRenderBackend: expected }),
		);
	}, 15_000);

	it("removes failed native writes without creating an unhandled rejection", async () => {
		const sink = createNativeSink();
		const write = Promise.reject(new Error("Native write failed"));
		sink.writer.track(write);
		await expect(write).rejects.toThrow("Native write failed");
		expect(sink.writer.writePromises.size).toBe(0);
	});

	it.each([
		"returned",
		"thrown",
		"write",
		"cancelled",
		"both-fail",
		"decode",
	])("handles a native runtime failure: %s", async (failure) => {
		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			timeline: testRenderTimeline(),
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			wallpaper: "#000000",
			backendPreference: "auto",
		} as never);
		const internals = exporter as unknown as { sink: { encoderError: Error | null } };
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const start = vi.spyOn(NativeFfmpegSink.prototype, "start").mockResolvedValue(true);
		const initialize = vi
			.spyOn(WebCodecsSink.prototype, "start")
			.mockImplementation(async () => {
				if (failure === "both-fail") throw new Error("WebCodecs unavailable");
				return true;
			});
		vi.spyOn(NativeFfmpegSink.prototype, "finishSession").mockImplementation(async () => {
			if (failure === "cancelled") exporter.cancel();
			if (failure === "thrown" || failure === "cancelled")
				throw new Error("Native finish failed");
			return { success: false, error: "Native finish failed" };
		});
		if (failure === "write" || failure === "decode") {
			mocks.streamingDecoderDecodeAll.mockImplementationOnce(async () => {
				const error = new Error(
					failure === "write" ? "Native write failed" : "Source decode failed",
				);
				if (failure === "write") internals.sink.encoderError = error;
				throw error;
			});
		}
		const result = await exporter.export();
		expect(start).toHaveBeenCalledTimes(1);
		const shouldRetry = failure !== "cancelled" && failure !== "decode";
		expect(initialize).toHaveBeenCalledTimes(shouldRetry ? 1 : 0);
		expect(result.success).toBe(shouldRetry && failure !== "both-fail");
		if (shouldRetry)
			expect(log).toHaveBeenCalledWith(
				expect.stringContaining("restarting once with WebCodecs"),
			);
		if (failure === "both-fail") {
			expect(result.error).toContain("Native finish failed");
			expect(result.error).toContain("WebCodecs unavailable");
		}
		if (failure === "cancelled") expect(result.error).toBe("Export cancelled");
	});

	it("falls back to WebCodecs instead of surfacing a native error when the native encoder is unavailable", async () => {
		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			timeline: testRenderTimeline(),
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			wallpaper: "#101010",
			padding: 0,
			borderRadius: 0,
			backgroundBlur: 0,
			shadowIntensity: 0,
			showShadow: false,
			cropRegion: { x: 0, y: 0, width: 1, height: 1 },
			backendPreference: "native",
		} as never);

		vi.spyOn(NativeFfmpegSink.prototype, "start").mockImplementation(async function (
			this: NativeFfmpegSink,
		) {
			this.failureReason = "Native encoder unavailable";
			return false;
		});
		const initializeEncoder = stubWebCodecsStart();

		const result = await exporter.export();

		expect(result.success).toBe(true);
		expect(result.error).toBeUndefined();
		expect(result.blob).toBeInstanceOf(Blob);
		expect(initializeEncoder).toHaveBeenCalledTimes(1);
		expect(mocks.muxerFinalize).toHaveBeenCalledTimes(1);
	}, 15_000);

	it.each([
		"auto",
		"native",
	] as const)("streams %s exports through the native encoder", async (backendPreference) => {
		const nativeResult = {
			success: true,
			blob: new Blob([], { type: "video/mp4" }),
		};
		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			timeline: testRenderTimeline(),
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			wallpaper: "#101010",
			padding: 0,
			borderRadius: 0,
			backgroundBlur: 0,
			shadowIntensity: 0,
			showShadow: false,
			cropRegion: { x: 0, y: 0, width: 1, height: 1 },
			backendPreference,
		} as never);

		const tryStartNativeVideoExport = vi
			.spyOn(NativeFfmpegSink.prototype, "start")
			.mockResolvedValue(true);
		const finishNativeVideoExport = vi
			.spyOn(NativeFfmpegSink.prototype, "finishSession")
			.mockResolvedValue(nativeResult);

		const result = await exporter.export();

		expect(result.success).toBe(true);
		expect(result.blob).toBe(nativeResult.blob);
		expect(tryStartNativeVideoExport).toHaveBeenCalledTimes(1);
		expect(mocks.streamingDecoderLoadMetadata).toHaveBeenCalledTimes(1);
		expect(finishNativeVideoExport).toHaveBeenCalledTimes(1);
	}, 15_000);

	it("retries the main decode path once with a fresh media source", async () => {
		mocks.streamingDecoderGetEffectiveDuration.mockReturnValue(1);
		mocks.streamingDecoderDecodeAll
			.mockRejectedValueOnce(
				new Error("readAVPacket pipeline failed: Failed after 3 attempts"),
			)
			.mockResolvedValueOnce(undefined);

		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			timeline: testRenderTimeline(),
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			wallpaper: "#101010",
			padding: 0,
			borderRadius: 0,
			backgroundBlur: 0,
			shadowIntensity: 0,
			showShadow: false,
			cropRegion: { x: 0, y: 0, width: 1, height: 1 },
			backendPreference: "webcodecs",
		} as never);

		stubWebCodecsStart();

		const result = await exporter.export();

		expect(result.success).toBe(true);
		expect(mocks.streamingDecoderLoadMetadata).toHaveBeenCalledTimes(2);
		expect(mocks.streamingDecoderLoadMetadata.mock.calls[0]).toEqual([
			"file:///recording.mp4",
			{
				useFallbackMediaSource: false,
			},
		]);
		expect(mocks.streamingDecoderLoadMetadata.mock.calls[1]).toEqual([
			"file:///recording.mp4",
			{
				useFallbackMediaSource: true,
			},
		]);
		expect(mocks.streamingDecoderDecodeAll).toHaveBeenCalledTimes(2);
		expect(mocks.muxerFinalize).toHaveBeenCalledTimes(1);
	});

	it("builds actionable diagnostics for input decoder failures", () => {
		const metrics = new ExportMetricsRecorder();
		metrics.renderBackend = "webgpu";
		metrics.encodeBackend = "ffmpeg";
		metrics.encoderName = "h264-stream-copy";
		metrics.processedFrameCount = 314;
		metrics.totalExportStartTimeMs = 1;
		metrics.effectiveDurationSec = 10;
		metrics.backpressureProfile = {
			name: "webcodecs-balanced-plus",
			maxDecodeQueue: 12,
			maxPendingFrames: 32,
			maxEncodeQueue: 72,
		} as never;
		const context = {
			config: {
				width: 1200,
				height: 570,
				frameRate: 60,
				bitrate: 8_000_000,
				backendPreference: "auto" as const,
			},
			sourceVideoInfo: mocks.videoInfo as never,
			metrics,
			mediaSourceRetryAttempted: true,
			lastNativeExportError: null,
			nowMs: 1_000,
			runtimeDiagnostics: {
				appVersion: "1.4.0",
				userAgent: "FrameloTest/1.0 Electron/43.1.0",
				logicalProcessors: 12,
				deviceMemoryGb: 8,
				hardware: {
					platform: "darwin",
					release: "25.0.0",
					arch: "arm64",
					cpuModel: "Apple M4 Max",
					logicalProcessors: 16,
					totalMemoryGb: 64,
					machineModel: "Mac16,5",
					gpus: [
						{
							name: "Apple M4 Max",
							vendor: "Apple",
							active: true,
						},
					],
					gpuFeatures: {
						videoDecode: "enabled",
						videoEncode: "enabled",
						webgl: "enabled",
						webgpu: "enabled",
					},
				} satisfies ExportHardwareInfo,
			},
		};

		const report = buildExportFailureMessage(
			new Error(
				"[VIDEO_DECODE_ENCODING_ERROR] VideoDecoder failure: EncodingError: bad frame",
			),
			context,
		);

		expect(report).toContain("Failure code: VIDEO_DECODE_ENCODING_ERROR");
		expect(report).toContain("Failure stage: Input video decoding");
		expect(report).toContain("Output: 1200x570 @ 60 FPS; 8.00 Mbps; mode=default");
		expect(report).toContain("Framelo version: 1.4.0");
		expect(report).toContain("Runtime: FrameloTest/1.0 Electron/43.1.0");
		expect(report).toContain("Platform: macOS");
		expect(report).toContain("System: darwin 25.0.0 (arm64); model=Mac16,5");
		expect(report).toContain("CPU: Apple M4 Max; 16 logical processors");
		expect(report).toContain("Memory: 64 GB");
		expect(report).toContain("GPU 1: Apple M4 Max; active");
		expect(report).toContain(
			"GPU acceleration: video decode=enabled; video encode=enabled; WebGL=enabled; WebGPU=enabled",
		);
		expect(report).toContain("Source: h264 1920x1080 @ 30.000 FPS; 1.000s");
		expect(report).toContain("Source audio: none");
		expect(report).toContain("Progress at failure: 314/600 (52.3%) rendered frames after");
		expect(report).toContain("Media source retry: attempted with a fresh source");
		expect(report).toContain(
			"Pipeline tuning: webcodecs-balanced-plus; decode queue=12; pending frames=32; encode queue=72",
		);
		expect(report).toContain("If only this recording fails");
		expect(report).not.toContain("Exports use WebCodecs or the native encoder");
	});

	it("forwards the scene settings, cursor click effects included, into the export frame renderer", async () => {
		const { VideoExporter } = await import("./videoExporter");
		const { FrameRenderer } = await import("./frameRenderer");
		mocks.streamingDecoderGetEffectiveDuration.mockReturnValue(1);
		const settings = normalizeSceneSettings({
			wallpaper: "#101010",
			padding: 0,
			borderRadius: 24,
			backgroundBlur: 0,
			shadowIntensity: 0,
			cursorClickEffect: "echo",
			cursorClickEffectColor: "#22C55E",
			cursorClickEffectScale: 1.4,
			cursorClickEffectOpacity: 0.65,
			cursorClickEffectDurationMs: 720,
		});

		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			timeline: testRenderTimeline(),
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			settings,
			backendPreference: "webcodecs",
		} as never);

		stubWebCodecsStart();

		const result = await exporter.export();

		expect(result.success).toBe(true);
		expect(FrameRenderer).toHaveBeenCalledWith(expect.objectContaining({ settings }));
		const [rendererConfig] = vi.mocked(FrameRenderer).mock.calls.at(-1) as [
			{ settings: typeof settings },
		];
		expect(rendererConfig.settings).toBe(settings);
		expect(rendererConfig.settings.cursor).toMatchObject({
			clickEffect: "echo",
			clickEffectColor: "#22C55E",
			clickEffectScale: 1.4,
			clickEffectOpacity: 0.65,
			clickEffectDurationMs: 720,
		});
	});

	it("waiting for encode capacity resolves when capacity is notified", async () => {
		const capacity = new CapacityWaiters();
		let resolved = false;
		const waitPromise = capacity.wait(1000).then(() => {
			resolved = true;
		});
		expect(resolved).toBe(false);
		capacity.notify();
		await waitPromise;
		expect(resolved).toBe(true);
	});

	it("waiting for encode capacity resolves on fallback timeout when capacity notification is absent", async () => {
		const capacity = new CapacityWaiters();
		const start = Date.now();
		await capacity.wait(20);
		const elapsed = Date.now() - start;
		expect(elapsed).toBeGreaterThanOrEqual(15);
	});

	it("flushes pending native write batch before awaiting capacity when encode queue reaches limit", async () => {
		const writeFramesMock = vi.fn().mockResolvedValue({ success: true });
		vi.stubGlobal("window", {
			electronAPI: {
				nativeVideoExportWriteFrames: writeFramesMock,
			},
		});

		class MockVideoFrame {
			constructor(_canvas: unknown, _init: unknown) {}
			close() {}
		}
		vi.stubGlobal("VideoFrame", MockVideoFrame);

		let queueSize = 64;
		const mockEncoder = {
			get encodeQueueSize() {
				return queueSize;
			},
			encode: vi.fn(() => {
				queueSize = 1;
			}),
		};

		const capacity = new CapacityWaiters();
		const sink = createNativeSink(capacity);

		sink.encoder = mockEncoder;
		sink.sessionId = "test-session";
		sink.writer.pendingChunks = [new Uint8Array([1, 2, 3])];
		sink.writer.pendingBytes = 3;

		const waitSpy = vi.spyOn(capacity, "wait").mockImplementation(async () => {
			queueSize = 0;
		});

		await sink.encode({ getCanvas: () => ({}) }, 0, 33333, 0);

		expect(writeFramesMock).toHaveBeenCalledWith("test-session", [expect.any(Uint8Array)]);
		expect(waitSpy).toHaveBeenCalled();
		expect(mockEncoder.encode).toHaveBeenCalled();
	});

	describe("a native frame write that never answers", () => {
		const NEVER = () => new Promise<never>(() => {});

		afterEach(() => {
			vi.useRealTimers();
		});

		it("times out as a native write failure instead of waiting forever", async () => {
			vi.useFakeTimers();
			vi.stubGlobal("window", {
				electronAPI: { nativeVideoExportWriteFrames: vi.fn(NEVER) },
			});
			const encoder = { encodeQueueSize: 0, encode: vi.fn() };
			const sink = createNativeSink();
			sink.encoder = encoder;
			sink.sessionId = "stuck";
			sink.setMaxWritesInFlight(1);
			sink.writer.queue("stuck", new Uint8Array([1, 2, 3]));
			sink.writer.flush("stuck");
			expect(sink.writer.writePromises.size).toBe(1);

			const frame = sink.encode({ getCanvas: () => ({}) }, 33_333, 33_333, 1);
			const settled = expect(frame).rejects.toThrow(
				"Export timed out during native frame write after 10 minutes",
			);
			await vi.advanceTimersByTimeAsync(10 * 60_000 - 1);
			expect(sink.encoderError).toBeNull();
			await vi.advanceTimersByTimeAsync(1);
			await settled;
			expect(sink.encoderError?.message).toContain("native frame write");
			expect(encoder.encode).not.toHaveBeenCalled();
		});

		it("restarts the export with WebCodecs", async () => {
			vi.useFakeTimers();
			vi.stubGlobal("window", {
				electronAPI: { nativeVideoExportWriteFrames: vi.fn(NEVER) },
			});
			const exporter = new VideoExporter({
				videoUrl: "file:///recording.mp4",
				timeline: testRenderTimeline(),
				width: 1920,
				height: 1080,
				frameRate: 30,
				bitrate: 8_000_000,
				wallpaper: "#000000",
				backendPreference: "auto",
			} as never);
			const internals = exporter as unknown as { sink: NativeSinkInternals };
			const log = vi.spyOn(console, "error").mockImplementation(() => {});
			vi.spyOn(NativeFfmpegSink.prototype, "start").mockResolvedValue(true);
			const initialize = stubWebCodecsStart();
			mocks.streamingDecoderDecodeAll.mockImplementationOnce(async () => {
				const sink = internals.sink;
				sink.writer.queue("stuck", new Uint8Array([1]));
				sink.writer.flush("stuck");
				await sink.writer.awaitOldest();
			});

			const result = exporter.export();
			await vi.advanceTimersByTimeAsync(10 * 60_000 + 1_000);

			expect((await result).success).toBe(true);
			expect(initialize).toHaveBeenCalledTimes(1);
			expect(log).toHaveBeenCalledWith(
				expect.stringContaining("restarting once with WebCodecs"),
			);
		});
	});

	it("wakes capacity waiters when output chunk is received even before batch is full", async () => {
		const capacity = new CapacityWaiters();
		const sink = createNativeSink(capacity);

		let resolved = false;
		const waitPromise = capacity.wait(1000).then(() => {
			resolved = true;
		});

		sink.writer.queue("test-session", new Uint8Array([1, 2, 3]));
		capacity.notify();

		await waitPromise;
		expect(resolved).toBe(true);
		expect(sink.writer.pendingChunks.length).toBe(1);
	});

	it("successfully exports clip regions through all frames to completion with progress reaching 100%", async () => {
		const progressEvents: Array<{ phase: string; currentFrame: number; totalFrames: number }> =
			[];
		mocks.streamingDecoderGetEffectiveDuration.mockReturnValue(1); // 1s = 30 frames
		mocks.streamingDecoderDecodeAll.mockImplementationOnce(
			async (_fps, _trim, _speed, onFrame, clips) => {
				expect(clips).toBeDefined();
				expect(clips).toHaveLength(2);
				for (let i = 0; i < 30; i++) {
					await onFrame(
						{ timestamp: i * 33333, close: vi.fn() } as unknown as VideoFrame,
						i * 33333,
						i * 33.33,
						i * 33.33,
					);
				}
			},
		);

		const exporter = new VideoExporter({
			videoUrl: "file:///recording.mp4",
			width: 1920,
			height: 1080,
			frameRate: 30,
			bitrate: 8_000_000,
			wallpaper: "#101010",
			padding: 0,
			borderRadius: 0,
			backgroundBlur: 0,
			shadowIntensity: 0,
			showShadow: false,
			cropRegion: { x: 0, y: 0, width: 1, height: 1 },
			backendPreference: "webcodecs",
			timeline: testRenderTimeline({
				clipRegions: [
					{ id: "clip-1", startMs: 0, endMs: 500, sourceStartMs: 0, speed: 1 },
					{ id: "clip-2", startMs: 500, endMs: 1000, sourceStartMs: 1500, speed: 1 },
				],
			}),
			onProgress: (p) => {
				progressEvents.push({
					phase: p.phase,
					currentFrame: p.currentFrame,
					totalFrames: p.totalFrames,
				});
			},
		} as never);

		stubWebCodecsStart();
		vi.spyOn(WebCodecsSink.prototype, "encode").mockResolvedValue();

		const result = await exporter.export();

		expect(result.success).toBe(true);
		expect(result.blob).toBeInstanceOf(Blob);
		expect(progressEvents.length).toBeGreaterThan(0);
		// Verified: frames proceed past 2% all the way through 30/30 (100%) and finalization
		const maxFrame = Math.max(...progressEvents.map((e) => e.currentFrame));
		expect(maxFrame).toBe(30);
		expect(progressEvents.some((e) => e.phase === "finalizing")).toBe(true);
	});
});
