import { isAacAudioEncodingSupported } from "./audioProcessorShared";
import { getDefaultExportRenderBackend } from "./backendPolicy";
import { CapacityWaiters } from "./capacityWaiters";
import { requiresClipTimelineRendering } from "./clipTimeline";
import { type ExportBackpressureProfile, getExportBackpressureProfile } from "./exportTuning";
import { FrameRenderer } from "./frameRenderer";
import { type DecodedVideoInfo, StreamingVideoDecoder } from "./streamingDecoder";
import type { ExportResult } from "./types";
import type { EncodeSink, EncodeSinkContext } from "./videoExporter/encodeSink";
import { ExportAudioPipeline } from "./videoExporter/exportAudioPipeline";
import {
	buildExportFailureMessage,
	collectExportRuntimeDiagnostics,
	type ExportRuntimeDiagnostics,
} from "./videoExporter/exportErrorGuidance";
import { ExportMetricsRecorder, nowMs } from "./videoExporter/exportMetricsRecorder";
import {
	ExportProgressReporter,
	IDLE_ENCODE_QUEUE_STATS,
} from "./videoExporter/exportProgressReporter";
import { buildNativeAudioPlan, type ExportAudioDecision } from "./videoExporter/nativeAudioPlan";
import { NativeFfmpegSink } from "./videoExporter/nativeFfmpegSink";
import { ExportRunState, type VideoExporterConfig } from "./videoExporter/videoExporterConfig";
import { WebCodecsSink } from "./videoExporter/webCodecsSink";

const MEDIA_SOURCE_RETRY_ERROR_TOKENS = [
	"readavpacket",
	"get_media_info",
	"avfoundation",
	"failed after 3 attempts",
	"pipeline failed",
];

/** Retry decisions that carry across export attempts. */
interface ExportRetryState {
	useFallbackMediaSource: boolean;
	retriedWithFallbackMediaSource: boolean;
	nativeFailure: string | null;
}

/** One export attempt's progress; its error handling reads `inSinkStage`. */
interface ExportAttemptState {
	retryExport: boolean;
	/** Inside the sink's `encode` or `finish` (a native failure there restarts with WebCodecs). */
	inSinkStage: boolean;
	frameIndex: number;
	/** Microseconds per output frame. */
	frameDuration: number;
	totalFrames: number;
}

/**
 * MP4 export: decodes the recording, renders every output frame with the frame renderer
 * and encodes it through the native FFmpeg sink, or WebCodecs when that is unavailable
 * or fails. Retries once with WebCodecs after a native failure and once with a fresh media
 * source after a decode failure.
 */
export class VideoExporter {
	private readonly config: VideoExporterConfig;
	private readonly run = new ExportRunState();
	private readonly metrics = new ExportMetricsRecorder();
	/** Wakes the frame loop when the encoder (or the native writes) have room again. */
	private readonly capacity = new CapacityWaiters();
	private readonly progress: ExportProgressReporter;
	private readonly audio: ExportAudioPipeline;
	private streamingDecoder: StreamingVideoDecoder | null = null;
	private renderer: FrameRenderer | null = null;
	/** Where this attempt's frames are encoded (see EncodeSink). */
	private sink: EncodeSink | null = null;
	/** Why the native path was unavailable or failed in this export, for the error report. */
	private lastNativeExportError: string | null = null;
	private sourceVideoInfo: DecodedVideoInfo | null = null;
	private mediaSourceRetryAttempted = false;
	private runtimeDiagnostics: ExportRuntimeDiagnostics = {};

	constructor(config: VideoExporterConfig) {
		this.config = config;
		this.progress = new ExportProgressReporter(
			config.onProgress,
			this.metrics,
			() => this.sink ?? IDLE_ENCODE_QUEUE_STATS,
		);
		this.audio = new ExportAudioPipeline(config, this.run, this.metrics, this.progress);
	}

	async export(): Promise<ExportResult> {
		const retry: ExportRetryState = {
			useFallbackMediaSource: false,
			retriedWithFallbackMediaSource: false,
			nativeFailure: null,
		};
		this.mediaSourceRetryAttempted = false;
		// Hardware diagnostics only feed error messages and logs, so they run while
		// the export sets up instead of delaying it (app.getGPUInfo is slow).
		this.runtimeDiagnostics = {};
		const runtimeDiagnosticsStartedAt = nowMs();
		const runtimeDiagnosticsReady = collectExportRuntimeDiagnostics()
			.then((diagnostics) => {
				this.runtimeDiagnostics = diagnostics;
				this.metrics.runtimeDiagnosticsTimeMs = nowMs() - runtimeDiagnosticsStartedAt;
			})
			.catch(() => undefined);

		while (true) {
			const attempt: ExportAttemptState = {
				retryExport: false,
				inSinkStage: false,
				frameIndex: 0,
				frameDuration: 0,
				totalFrames: 0,
			};
			try {
				return await this.runExportAttempt(attempt, retry);
			} catch (error) {
				// Error text includes the hardware diagnostics; give them a moment to land.
				await Promise.race([
					runtimeDiagnosticsReady,
					new Promise<void>((resolve) => setTimeout(resolve, 500)),
				]);
				const failure = this.resolveExportAttemptFailure(error, attempt, retry);
				if (failure) {
					return failure;
				}
			} finally {
				if (!attempt.retryExport && this.metrics.totalExportStartTimeMs > 0) {
					console.log(
						`[VideoExporter] Final metrics ${JSON.stringify(this.metrics.build())}`,
					);
				}
				this.cleanup();
			}
		}
	}

	cancel(): void {
		this.run.cancelled = true;
		this.streamingDecoder?.cancel();
		this.audio.cancel();
		this.sink?.cancel();
	}

	/**
	 * After a failed attempt: null when the export should run again (once with WebCodecs after
	 * a native failure, once with a fresh media source after a decode failure), else the result.
	 */
	private resolveExportAttemptFailure(
		error: unknown,
		attempt: ExportAttemptState,
		retry: ExportRetryState,
	): ExportResult | null {
		const sink = this.sink;
		const sinkError = sink?.encoderError ?? null;
		if (
			!this.run.cancelled &&
			!retry.nativeFailure &&
			sink?.fallsBackToWebCodecs &&
			(attempt.inSinkStage || sinkError)
		) {
			retry.nativeFailure = this.buildExportError(sinkError ?? error);
			console.error(
				"[VideoExporter] Native export failed; restarting once with WebCodecs.\n" +
					retry.nativeFailure,
			);
			attempt.retryExport = true;
			return null;
		}
		if (
			!this.run.cancelled &&
			!retry.useFallbackMediaSource &&
			!retry.retriedWithFallbackMediaSource &&
			this.shouldRetryWithFallbackMediaSource(error)
		) {
			retry.retriedWithFallbackMediaSource = true;
			this.mediaSourceRetryAttempted = true;
			retry.useFallbackMediaSource = true;
			attempt.retryExport = true;
			console.warn(
				"[VideoExporter] Primary decode path failed; retrying export once with a fresh media source.",
				error,
			);
			return null;
		}
		if (this.run.cancelled && !this.run.encoderError) {
			return {
				success: false,
				error: "Export cancelled",
				metrics: this.metrics.build(),
			};
		}

		const resolvedError = this.run.encoderError ?? error;
		console.error("Export error:", error);
		return {
			success: false,
			error: this.buildExportError(resolvedError),
			metrics: this.metrics.build(),
		};
	}

	private async runExportAttempt(
		attempt: ExportAttemptState,
		retry: ExportRetryState,
	): Promise<ExportResult> {
		this.cleanup();
		this.run.cancelled = false;
		this.run.encoderError = null;
		this.sourceVideoInfo = null;
		this.metrics.totalExportStartTimeMs = nowMs();
		const backendPreference = retry.nativeFailure
			? "webcodecs"
			: (this.config.backendPreference ?? "auto");
		this.lastNativeExportError = retry.nativeFailure;

		const sink = await this.startEncodeSink(backendPreference);
		const useNativeEncoder = sink.backend === "ffmpeg";
		const backpressureProfile = this.applyBackpressureProfile(sink);

		const streamingDecoder = this.createStreamingDecoder(backpressureProfile);
		const stageStartedAt = nowMs();
		const videoInfo = await streamingDecoder.loadMetadata(this.config.videoUrl, {
			useFallbackMediaSource: retry.useFallbackMediaSource,
		});
		this.sourceVideoInfo = videoInfo;
		this.metrics.metadataLoadTimeMs = nowMs() - stageStartedAt;
		const audio = await this.planExportAudio(videoInfo, useNativeEncoder);
		const effectiveDuration = streamingDecoder.getEffectiveDuration(
			this.config.timeline.trimRegions,
			this.config.timeline.speedRegions,
			this.config.timeline.clipRegions,
		);
		this.metrics.effectiveDurationSec = effectiveDuration;
		const totalFrames = Math.ceil(effectiveDuration * this.config.frameRate);
		attempt.totalFrames = totalFrames;

		await this.initializeFrameRenderer(videoInfo);

		const sinkContext: EncodeSinkContext = {
			totalFrames,
			audio,
			audioPipeline: this.audio,
			progress: this.progress,
			streamingDecoder,
		};
		console.log("[VideoExporter] Original duration:", videoInfo.duration, "s");
		console.log("[VideoExporter] Effective duration:", effectiveDuration, "s");
		console.log("[VideoExporter] Total frames to export:", totalFrames);
		console.log(`[VideoExporter] Using ${sink.label} encode path`);
		await sink.prepare(sinkContext);

		await this.runDecodeLoop(streamingDecoder, attempt);

		if (this.run.cancelled) {
			return this.buildCancelledExportResult();
		}

		this.progress.reportFinalizing(totalFrames, 96);

		attempt.inSinkStage = true;
		return sink.finish(sinkContext);
	}

	/**
	 * Starts the native sink, or WebCodecs when that is asked for or the native path
	 * is unavailable.
	 */
	private async startEncodeSink(backendPreference: string): Promise<EncodeSink> {
		const stageStartedAt = nowMs();
		if (backendPreference === "webcodecs") {
			return this.startWebCodecsSink();
		}

		const nativeSink = await this.startNativeSink();
		this.metrics.nativeSessionStartTimeMs = nowMs() - stageStartedAt;
		if (nativeSink) {
			return nativeSink;
		}
		console.warn(
			"[VideoExporter] Native export was unavailable; falling back to WebCodecs.",
			this.lastNativeExportError,
		);
		return this.startWebCodecsSink();
	}

	/** The started native sink, or null (with the reason in `lastNativeExportError`). */
	private async startNativeSink(): Promise<NativeFfmpegSink | null> {
		const sink = new NativeFfmpegSink(this.config, this.run, this.metrics, this.capacity);
		this.sink = sink;
		let started = false;
		try {
			started = await sink.start();
			return started ? sink : null;
		} finally {
			this.lastNativeExportError = sink.failureReason;
			if (!started) this.sink = null;
		}
	}

	private async startWebCodecsSink(): Promise<WebCodecsSink> {
		const sink = new WebCodecsSink(this.config, this.run, this.metrics, this.capacity);
		this.sink = sink;
		await sink.start();
		return sink;
	}

	private applyBackpressureProfile(sink: EncodeSink): ExportBackpressureProfile {
		const backpressureProfile = getExportBackpressureProfile({
			encodeBackend: sink.backend,
			width: this.config.width,
			height: this.config.height,
			frameRate: this.config.frameRate,
			encodingMode: this.config.encodingMode,
		});
		this.metrics.backpressureProfile = backpressureProfile;
		const maxInFlightNativeWrites = sink.applyBackpressure(backpressureProfile);

		console.log("[VideoExporter] Backpressure profile", {
			profile: backpressureProfile.name,
			encodeBackend: sink.backend,
			maxEncodeQueue: this.config.maxEncodeQueue ?? backpressureProfile.maxEncodeQueue,
			maxDecodeQueue: this.config.maxDecodeQueue ?? backpressureProfile.maxDecodeQueue,
			maxPendingFrames: this.config.maxPendingFrames ?? backpressureProfile.maxPendingFrames,
			maxInFlightNativeWrites,
		});
		return backpressureProfile;
	}

	private createStreamingDecoder(
		backpressureProfile: ExportBackpressureProfile,
	): StreamingVideoDecoder {
		this.streamingDecoder = new StreamingVideoDecoder({
			maxDecodeQueue: this.config.maxDecodeQueue ?? backpressureProfile.maxDecodeQueue,
			maxPendingFrames: this.config.maxPendingFrames ?? backpressureProfile.maxPendingFrames,
		});
		return this.streamingDecoder;
	}

	/** How this export's audio is produced, and whether it is muxed by FFmpeg afterwards. */
	private async planExportAudio(
		videoInfo: DecodedVideoInfo,
		useNativeEncoder: boolean,
	): Promise<ExportAudioDecision> {
		const nativeAudioPlan = buildNativeAudioPlan(this.config, videoInfo);
		const shouldUsePitchPreservingFfmpegAudio =
			nativeAudioPlan.audioMode === "edited-track" &&
			nativeAudioPlan.strategy === "filtergraph-fast-path";
		const shouldUseFfmpegAudioFallback =
			!useNativeEncoder &&
			nativeAudioPlan.audioMode !== "none" &&
			// The PCM/FFmpeg path preserves AAC priming; WebCodecs AAC can shift clip cuts.
			(requiresClipTimelineRendering(this.config.timeline.clipRegions) ||
				shouldUsePitchPreservingFfmpegAudio ||
				!(await isAacAudioEncodingSupported()));
		return {
			nativeAudioPlan,
			shouldUsePitchPreservingFfmpegAudio,
			shouldUseFfmpegAudioFallback,
		};
	}

	private async initializeFrameRenderer(videoInfo: DecodedVideoInfo): Promise<void> {
		const stageStartedAt = nowMs();
		this.renderer = new FrameRenderer({
			timelineEffects: true,
			width: this.config.width,
			height: this.config.height,
			preferredRenderBackend:
				this.config.preferredRenderBackend ?? getDefaultExportRenderBackend(),
			settings: this.config.settings,
			timeline: this.config.timeline,
			webcamUrl: this.config.webcamUrl,
			videoWidth: videoInfo.width,
			videoHeight: videoInfo.height,
			previewWidth: this.config.previewWidth,
			previewHeight: this.config.previewHeight,
		});
		await this.renderer.initialize();
		this.metrics.rendererInitTimeMs = nowMs() - stageStartedAt;
		this.metrics.renderBackend = this.renderer.getRendererBackend();
		console.log(`[VideoExporter] Using ${this.metrics.renderBackend} render backend`);
	}

	private async runDecodeLoop(
		streamingDecoder: StreamingVideoDecoder,
		attempt: ExportAttemptState,
	): Promise<void> {
		attempt.frameDuration = 1_000_000 / this.config.frameRate; // in microseconds
		attempt.frameIndex = 0;
		this.progress.start();
		const decodeLoopStartedAt = nowMs();

		await streamingDecoder.decodeAll(
			this.config.frameRate,
			this.config.timeline.trimRegions,
			this.config.timeline.speedRegions,
			(videoFrame, _exportTimestampUs, sourceTimestampMs, cursorTimestampMs) =>
				this.exportDecodedFrame(attempt, videoFrame, sourceTimestampMs, cursorTimestampMs),
			this.config.timeline.clipRegions,
		);
		this.metrics.decodeLoopTimeMs = nowMs() - decodeLoopStartedAt;
	}

	/** Renders and encodes one output frame of the decode loop. */
	private async exportDecodedFrame(
		attempt: ExportAttemptState,
		videoFrame: VideoFrame | null,
		sourceTimestampMs: number,
		cursorTimestampMs: number,
	): Promise<void> {
		const callbackStartedAt = nowMs();
		if (this.run.cancelled) {
			return;
		}

		const { frameDuration } = attempt;
		const timestamp = attempt.frameIndex * frameDuration;
		const renderer = this.renderer!;
		const renderStartedAt = nowMs();
		await renderer.renderFrame(
			videoFrame,
			sourceTimestampMs * 1000,
			cursorTimestampMs * 1000,
			frameDuration,
			timestamp,
		);
		this.metrics.renderFrameTimeMs += nowMs() - renderStartedAt;

		if (this.run.cancelled) {
			return;
		}

		attempt.inSinkStage = true;
		await this.sink!.encode(renderer, timestamp, frameDuration, attempt.frameIndex);
		attempt.inSinkStage = false;
		this.metrics.frameCallbackTimeMs += nowMs() - callbackStartedAt;
		attempt.frameIndex++;
		this.metrics.processedFrameCount = attempt.frameIndex;
		this.progress.report(attempt.frameIndex, attempt.totalFrames, "extracting");
	}

	private buildCancelledExportResult(): ExportResult {
		if (this.run.encoderError) {
			return {
				success: false,
				error: this.buildExportError(this.run.encoderError),
				metrics: this.metrics.build(),
			};
		}

		return {
			success: false,
			error: "Export cancelled",
			metrics: this.metrics.build(),
		};
	}

	private shouldRetryWithFallbackMediaSource(error: unknown): boolean {
		const resolvedError = this.run.encoderError ?? error;
		const message =
			resolvedError instanceof Error ? resolvedError.message : String(resolvedError);
		const normalizedMessage = message.toLowerCase();
		return MEDIA_SOURCE_RETRY_ERROR_TOKENS.some((token) => normalizedMessage.includes(token));
	}

	private buildExportError(error: unknown): string {
		return buildExportFailureMessage(error, {
			config: this.config,
			runtimeDiagnostics: this.runtimeDiagnostics,
			sourceVideoInfo: this.sourceVideoInfo,
			metrics: this.metrics,
			mediaSourceRetryAttempted: this.mediaSourceRetryAttempted,
			lastNativeExportError: this.lastNativeExportError,
			nowMs: nowMs(),
		});
	}

	private cleanup(): void {
		this.sink?.abort();
		this.sink = null;

		if (this.streamingDecoder) {
			try {
				this.streamingDecoder.destroy();
			} catch (e) {
				console.warn("Error destroying streaming decoder:", e);
			}
			this.streamingDecoder = null;
		}

		if (this.renderer) {
			try {
				this.renderer.destroy();
			} catch (e) {
				console.warn("Error destroying renderer:", e);
			}
			this.renderer = null;
		}

		this.audio.dispose();
		this.run.encoderError = null;
		this.metrics.reset();
		this.progress.reset();
		this.capacity.notify();
		this.lastNativeExportError = null;
	}
}
