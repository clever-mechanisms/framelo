import type { CapacityWaiters } from "../capacityWaiters";
import { type ExportBackpressureProfile, NATIVE_H264_ENCODE_QUEUE_LIMIT } from "../exportTuning";
import { buildAnnexBVideoEncoderConfig } from "../mp4Support";
import type { ExportResult, ExportVideoCodec } from "../types";
import { EXPORT_CANVAS_COLOR_SPACE } from "../videoColorSpace";
import type { EncodeSink, EncodeSinkContext, RenderedFrameSource } from "./encodeSink";
import type { ExportAudioPipeline, RenderedEditedAudio } from "./exportAudioPipeline";
import type { ExportMetricsRecorder } from "./exportMetricsRecorder";
import { nowMs } from "./exportMetricsRecorder";
import type { ExportProgressReporter } from "./exportProgressReporter";
import { getNativeSourceAudioMuxOptions, type NativeAudioPlan } from "./nativeAudioPlan";
import { NativeChunkWriter, type NativeChunkWriterOwner } from "./nativeChunkWriter";
import type { ExportRunState, VideoExporterConfig } from "./videoExporterConfig";

// Fallback poll while waiting for the native H.264 encoder queue to drain.
const NATIVE_ENCODE_CAPACITY_POLL_MS = 50;

/**
 * The native path: a WebCodecs Annex B encoder whose chunks stream in batches to an
 * FFmpeg session in the main process, which muxes the MP4 (and its audio) at the end.
 */
export class NativeFfmpegSink implements EncodeSink, NativeChunkWriterOwner {
	readonly backend = "ffmpeg";
	readonly label = "native";
	readonly fallsBackToWebCodecs = true;
	private sessionId: string | null = null;
	private encoder: VideoEncoder | null = null;
	private readonly writer: NativeChunkWriter;
	/** A native encoder or write failure; the export then restarts once with WebCodecs. */
	encoderError: Error | null = null;
	/** Why `start` could not open a native session, or null. */
	failureReason: string | null = null;

	constructor(
		private readonly config: VideoExporterConfig,
		private readonly run: ExportRunState,
		private readonly metrics: ExportMetricsRecorder,
		private readonly capacity: CapacityWaiters,
	) {
		this.writer = new NativeChunkWriter(this, run, metrics, capacity);
	}

	get encoderQueueSize(): number {
		return 0;
	}

	get pendingEncodeQueue(): number {
		return 0;
	}

	get encodeBacklog(): number {
		return 0;
	}

	get nativeWriteInFlight(): number {
		return this.writer.inFlight;
	}

	/** The open native session, for audio prepared while frames render. */
	get activeSessionId(): string | null {
		return this.sessionId;
	}

	/** How many frame-chunk writes may be in flight to the main process. */
	setMaxWritesInFlight(maxWritesInFlight: number): void {
		this.writer.setMaxWritesInFlight(maxWritesInFlight);
	}

	/** Caps the frame-chunk writes in flight (the config's override, else the profile's). */
	applyBackpressure(profile: ExportBackpressureProfile): number {
		const maxWritesInFlight = Math.max(
			1,
			Math.floor(this.config.maxInFlightNativeWrites ?? profile.maxInFlightNativeWrites),
		);
		this.setMaxWritesInFlight(maxWritesInFlight);
		return maxWritesInFlight;
	}

	/** Starts preparing the audio in the main process while the frames render. */
	async prepare({ audio, audioPipeline }: EncodeSinkContext): Promise<void> {
		audioPipeline.startNativePreparation(this.sessionId, audio.nativeAudioPlan);
	}

	/** Opens a native session with a supported encoder; false (with `failureReason`) otherwise. */
	async start(): Promise<boolean> {
		this.failureReason = null;

		if (typeof window === "undefined" || !window.electronAPI?.nativeVideoExportStart) {
			this.failureReason = "Native export is not available in this build.";
			return false;
		}

		if (!this.checkPreconditions()) {
			return false;
		}

		let found: Awaited<ReturnType<NativeFfmpegSink["findEncoderConfig"]>>;
		try {
			found = await this.findEncoderConfig();
		} catch (error) {
			this.failureReason = error instanceof Error ? error.message : String(error);
			console.warn("[VideoExporter] Native encoder support check failed", error);
			return false;
		}

		if (!found) {
			this.failureReason = `H.264 Annex B encoding is not supported at ${this.config.width}x${this.config.height}.`;
			return false;
		}

		const result = await window.electronAPI.nativeVideoExportStart({
			width: this.config.width,
			height: this.config.height,
			frameRate: this.config.frameRate,
			bitrate: this.config.bitrate,
			encodingMode: this.config.encodingMode ?? "balanced",
			inputMode: found.videoCodec === "hevc" ? "hevc-stream" : "h264-stream",
		});

		if (!result.success || !result.sessionId) {
			this.failureReason =
				result.error || "Native export could not be started on this system.";
			console.warn("[VideoExporter] Native export unavailable", result.error);
			return false;
		}

		this.sessionId = result.sessionId;
		this.failureReason = null;
		this.metrics.encodeBackend = "ffmpeg";
		this.metrics.encoderName = `${found.videoCodec}-stream-copy`;
		this.writer.clearPending();

		return this.startEncoder(result.sessionId, found.encoderConfig);
	}

	async encode(
		frameSource: RenderedFrameSource,
		timestamp: number,
		frameDuration: number,
		frameIndex: number,
	): Promise<void> {
		if (!this.encoder || !this.sessionId) {
			if (this.run.cancelled) return;
			throw new Error("Native export session is not active");
		}
		this.throwIfEncoderFailed();
		const writeWaitStartedAt = nowMs();
		while (this.writer.isFull) {
			await this.writer.awaitOldest();
			if (this.run.cancelled) return;
			this.throwIfEncoderFailed();
		}
		const encodeWaitStartedAt = nowMs();
		this.metrics.nativeWriteTimeMs += encodeWaitStartedAt - writeWaitStartedAt;
		const encodeQueueLimit = this.getEncodeQueueLimit();
		while (this.encoder.encodeQueueSize >= encodeQueueLimit) {
			this.metrics.encodeWaitEvents++;
			if (this.writer.hasPendingChunks) {
				this.writer.flush(this.sessionId);
			}
			await this.capacity.wait(NATIVE_ENCODE_CAPACITY_POLL_MS);
			if (this.run.cancelled) return;
			this.throwIfEncoderFailed();
		}
		const captureStartedAt = nowMs();
		this.metrics.encodeWaitTimeMs += captureStartedAt - encodeWaitStartedAt;
		this.metrics.peakEncodeQueueSize = Math.max(
			this.metrics.peakEncodeQueueSize,
			this.encoder.encodeQueueSize,
		);
		const canvas = frameSource.getCanvas();
		// @ts-expect-error - colorSpace is supported at runtime but missing from this DOM typing.
		const frame = new VideoFrame(canvas, {
			timestamp,
			duration: frameDuration,
			colorSpace: EXPORT_CANVAS_COLOR_SPACE,
		});
		try {
			this.encoder.encode(frame, { keyFrame: frameIndex % 300 === 0 });
		} finally {
			frame.close();
		}
		this.metrics.nativeCaptureTimeMs += nowMs() - captureStartedAt;
	}

	/** Flushes the encoder and finishes the session; throws when no MP4 came out. */
	async finish({
		totalFrames,
		audio: { nativeAudioPlan: audioPlan },
		audioPipeline: audio,
		progress,
	}: EncodeSinkContext): Promise<ExportResult> {
		const stageStartedAt = nowMs();
		progress.reportFinalizing(totalFrames, 99);
		const encoder = this.encoder;
		if (encoder) {
			await this.metrics.measureFinalizationStage("nativeEncoderFlushMs", async () => {
				await encoder.flush();
			});
		}
		const finishResult = await this.finishSession(audioPlan, audio, progress);
		this.metrics.finalizationTimeMs = nowMs() - stageStartedAt;
		if (!finishResult.success || (!finishResult.tempFilePath && !finishResult.blob)) {
			throw new Error(finishResult.error || "Native export failed");
		}

		return {
			success: true,
			tempFilePath: finishResult.tempFilePath,
			blob: finishResult.blob,
			metrics: this.metrics.build(),
		};
	}

	/** Writes the last chunks and has the main process mux the MP4 with the planned audio. */
	async finishSession(
		audioPlan: NativeAudioPlan,
		audio: ExportAudioPipeline,
		progress: ExportProgressReporter,
	): Promise<ExportResult> {
		if (!this.sessionId) {
			return {
				success: false,
				error: "Native export session is not active",
			};
		}

		let renderedAudio: RenderedEditedAudio | null = null;
		const usePreparedAudio = await audio.awaitNativePreparation();

		if (
			!usePreparedAudio &&
			audioPlan.audioMode === "edited-track" &&
			audioPlan.strategy === "offline-render-fallback"
		) {
			renderedAudio = await audio.renderEditedTrack(
				"native edited audio rendering",
				audioPlan.sourceAudioFallbackPaths,
			);
		}

		const sessionId = this.sessionId;
		console.log("[VideoExporter] Finalizing native export", {
			sessionId,
			audioMode: audioPlan.audioMode,
			editedTrackStrategy:
				audioPlan.audioMode === "edited-track" ? audioPlan.strategy : undefined,
			encoderName: this.metrics.encoderName ?? "unknown",
		});

		this.writer.flush(sessionId);
		await this.writer.awaitAll();
		this.run.throwIfCancelled();

		const result = await this.metrics.measureFinalizationStage(
			"nativeExportFinalizeMs",
			async () =>
				progress.awaitStage(
					window.electronAPI.nativeVideoExportFinish(sessionId, {
						...getNativeSourceAudioMuxOptions(
							audioPlan,
							this.metrics.effectiveDurationSec,
						),
						editedAudioData: renderedAudio?.editedAudioData,
						editedAudioMimeType: renderedAudio?.editedAudioMimeType ?? null,
						usePreparedAudio,
					}),
					"native export finalization",
					audioPlan.audioMode === "none" ? "default" : "audio",
				),
		);
		if (result.metrics) {
			this.metrics.finalizationStageMs.ffmpegAudioMuxBreakdown = result.metrics;
		}
		this.sessionId = null;

		if (!result.success) {
			return {
				success: false,
				error: result.error || "Failed to finalize the native export",
			};
		}

		this.metrics.encoderName = result.encoderName ?? this.metrics.encoderName;
		if (!result.tempPath) {
			return {
				success: false,
				error: "Native export did not return a temp path",
			};
		}

		return {
			success: true,
			tempFilePath: result.tempPath,
		};
	}

	/** Records a failed frame write as the native path's failure. */
	recordWriteFailure(error: Error): void {
		this.encoderError ??= error;
	}

	/** Cancels the native session at once (its writes and finalization stop). */
	cancel(): void {
		this.abort();
	}

	/** Closes the encoder and cancels the native session. */
	abort(): void {
		this.disposeEncoder();

		const sessionId = this.sessionId;
		this.sessionId = null;
		if (sessionId && typeof window !== "undefined") {
			void window.electronAPI.nativeVideoExportCancel(sessionId);
		}
	}

	private throwIfEncoderFailed(): void {
		if (this.encoderError) throw this.encoderError;
	}

	private getEncodeQueueLimit(): number {
		if (typeof this.config.maxEncodeQueue === "number" && this.config.maxEncodeQueue > 0) {
			return Math.floor(this.config.maxEncodeQueue);
		}

		return NATIVE_H264_ENCODE_QUEUE_LIMIT;
	}

	/** Even output size and a WebCodecs encoder; records why not otherwise. */
	private checkPreconditions(): boolean {
		if (this.config.width % 2 !== 0 || this.config.height % 2 !== 0) {
			this.failureReason = `Native export requires even output dimensions (${this.config.width}x${this.config.height}).`;
			console.warn(
				`[VideoExporter] Native export requires even output dimensions, falling back to WebCodecs (${this.config.width}x${this.config.height})`,
			);
			return false;
		}

		if (
			typeof VideoEncoder === "undefined" ||
			typeof VideoEncoder.isConfigSupported !== "function"
		) {
			this.failureReason = "Native export requires WebCodecs VideoEncoder support.";
			return false;
		}
		return true;
	}

	/** The first supported Annex B encoder config, HEVC (when requested) before H.264. */
	private async findEncoderConfig(): Promise<{
		encoderConfig: VideoEncoderConfig;
		videoCodec: ExportVideoCodec;
	} | null> {
		const requestedVideoCodec = this.config.videoCodec ?? "h264";
		// HEVC is opt-in; if this machine cannot encode it, keep exporting with H.264.
		const videoCodecOrder: ExportVideoCodec[] =
			requestedVideoCodec === "hevc" ? ["hevc", "h264"] : ["h264"];

		for (const candidateVideoCodec of videoCodecOrder) {
			const encoderConfig = await this.findSupportedAnnexBConfig(candidateVideoCodec);
			if (encoderConfig) {
				return { encoderConfig, videoCodec: candidateVideoCodec };
			}

			if (candidateVideoCodec === "hevc") {
				console.warn(
					`[VideoExporter] HEVC encoding is unavailable at ${this.config.width}x${this.config.height}; exporting H.264 instead.`,
				);
			}
		}
		return null;
	}

	/**
	 * Prefer hardware encoding, but fall back to software when the hardware encoder rejects
	 * the configuration.
	 */
	private async findSupportedAnnexBConfig(
		videoCodec: ExportVideoCodec,
	): Promise<VideoEncoderConfig | null> {
		for (const hardwareAcceleration of ["prefer-hardware", "prefer-software"] as const) {
			const candidateConfig = buildAnnexBVideoEncoderConfig({
				videoCodec,
				width: this.config.width,
				height: this.config.height,
				frameRate: this.config.frameRate,
				bitrate: this.config.bitrate,
				hardwareAcceleration,
			});
			const support = await VideoEncoder.isConfigSupported(candidateConfig);
			if (!support.supported) {
				continue;
			}

			if (hardwareAcceleration === "prefer-software") {
				console.warn(
					`[VideoExporter] Native hardware ${videoCodec} encoding is unavailable at ${this.config.width}x${this.config.height}; using software encoding instead.`,
				);
			}
			return candidateConfig;
		}
		return null;
	}

	/** Creates the Annex B encoder whose chunks stream into the native session. */
	private async startEncoder(
		sessionId: string,
		encoderConfig: VideoEncoderConfig,
	): Promise<boolean> {
		const encoder = new VideoEncoder({
			output: (chunk) => {
				if (this.run.cancelled || !this.sessionId) {
					return;
				}

				const buffer = new ArrayBuffer(chunk.byteLength);
				chunk.copyTo(buffer);
				this.writer.queue(sessionId, new Uint8Array(buffer));
				this.capacity.notify();
			},
			error: (error) => {
				if (this.sessionId !== sessionId) return;
				this.encoderError = error;
				this.capacity.notify();
			},
		});

		try {
			encoder.configure(encoderConfig);
		} catch (error) {
			this.failureReason = error instanceof Error ? error.message : String(error);
			try {
				encoder.close();
			} catch (closeError) {
				console.debug(
					"[VideoExporter] Ignoring error closing native H.264 encoder after startup failure:",
					closeError,
				);
			}
			this.sessionId = null;
			await window.electronAPI.nativeVideoExportCancel(sessionId);
			console.warn("[VideoExporter] Native encoder configure failed", error);
			return false;
		}

		// Wake the frame loop as soon as Chromium hands a queued frame to the
		// hardware encoder. Waiting for batched IPC flushes instead lets the loop
		// render bursts of frames in one long task, which starves the encoder.
		if (typeof encoder.addEventListener === "function") {
			encoder.addEventListener("dequeue", () => this.capacity.notify());
		}
		this.encoder = encoder;

		console.log("[VideoExporter] Native session ready (H264-stream)", {
			sessionId,
		});
		return true;
	}

	private disposeEncoder(): void {
		if (!this.encoder) {
			return;
		}

		try {
			this.encoder.close();
		} catch (error) {
			console.debug("[VideoExporter] Ignoring error closing native H.264 encoder:", error);
		}

		this.encoder = null;
	}
}
