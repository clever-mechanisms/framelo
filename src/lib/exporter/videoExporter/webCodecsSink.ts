import type { CapacityWaiters } from "../capacityWaiters";
import {
	capWebCodecsEncodeQueueLimit,
	getWebCodecsEncodeQueueLimit,
	getWebCodecsKeyFrameInterval,
	WEBCODECS_LATENCY_MODE_PREFERENCES,
} from "../exportTuning";
import {
	getHevcMp4Codec,
	getOrderedSupportedMp4EncoderCandidates,
	getVideoCodecFamily,
	type SupportedMp4EncoderPath,
} from "../mp4Support";
import { type MuxerFinalizeResult, VideoMuxer } from "../muxer";
import type { ExportResult } from "../types";
import { ENCODED_H264_COLOR_SPACE_FALLBACK, EXPORT_CANVAS_COLOR_SPACE } from "../videoColorSpace";
import type { EncodeSink, EncodeSinkContext, RenderedFrameSource } from "./encodeSink";
import type { ExportAudioPipeline } from "./exportAudioPipeline";
import type { ExportMetricsRecorder } from "./exportMetricsRecorder";
import { nowMs } from "./exportMetricsRecorder";
import type { ExportProgressReporter } from "./exportProgressReporter";
import type { ExportAudioDecision } from "./nativeAudioPlan";
import type { ExportRunState, VideoExporterConfig } from "./videoExporterConfig";

/**
 * Encodes rendered frames with a WebCodecs VideoEncoder and muxes them (and the WebCodecs
 * audio) into the MP4 with mediabunny. An encoder or muxer error cancels the export.
 */
export class WebCodecsSink implements EncodeSink {
	readonly backend = "webcodecs";
	readonly label = "WebCodecs";
	readonly fallsBackToWebCodecs = false;
	/** Encoder and muxer errors go to the run state (they cancel the export). */
	readonly encoderError = null;
	private encoder: VideoEncoder | null = null;
	private encodeQueue = 0;
	private queueLimit = 0;
	private keyFrameInterval = 0;
	private videoDescription: Uint8Array | undefined;
	private videoColorSpace: VideoColorSpaceInit | undefined;
	private pendingMuxing: Promise<void> = Promise.resolve();
	private chunkCount = 0;
	/** Codec string of the configured encoder. */
	private encoderCodec: string | null = null;
	private muxer: VideoMuxer | null = null;

	constructor(
		private readonly config: VideoExporterConfig,
		private readonly run: ExportRunState,
		private readonly metrics: ExportMetricsRecorder,
		private readonly capacity: CapacityWaiters,
	) {}

	get encoderQueueSize(): number {
		return this.encoder?.encodeQueueSize ?? 0;
	}

	get pendingEncodeQueue(): number {
		return this.encodeQueue;
	}

	get encodeBacklog(): number {
		return Math.max(this.encoder?.encodeQueueSize ?? 0, this.encodeQueue);
	}

	get nativeWriteInFlight(): number {
		return 0;
	}

	/** The muxer the audio goes into; only after `openMuxer`. */
	get videoMuxer(): VideoMuxer {
		if (!this.muxer) {
			throw new Error("WebCodecs muxer is not open");
		}
		return this.muxer;
	}

	/** Configures the first supported encoder path; throws when there is none. */
	async start(): Promise<boolean> {
		this.encodeQueue = 0;
		this.queueLimit =
			this.config.maxEncodeQueue ??
			capWebCodecsEncodeQueueLimit(
				getWebCodecsEncodeQueueLimit(this.config.frameRate, this.config.encodingMode),
			);
		this.keyFrameInterval = getWebCodecsKeyFrameInterval(
			this.config.frameRate,
			this.config.encodingMode,
		);
		this.pendingMuxing = Promise.resolve();
		this.chunkCount = 0;

		const encoderCandidates = this.getEncoderCandidates();

		console.log("[VideoExporter] WebCodecs tuning", {
			encodingMode: this.config.encodingMode ?? "balanced",
			keyFrameInterval: this.keyFrameInterval,
			latencyModes: WEBCODECS_LATENCY_MODE_PREFERENCES,
			queueLimit: this.queueLimit,
		});

		const encoder = new VideoEncoder({
			output: (chunk, meta) => this.handleEncodedChunk(chunk, meta),
			error: (error) => {
				console.error(
					`[VideoExporter] Encoder error (codec: ${this.encoderCodec}, ${this.config.width}x${this.config.height}):`,
					error,
				);
				this.run.encoderError = error instanceof Error ? error : new Error(String(error));
				this.run.cancelled = true;
				this.capacity.notify();
			},
		});
		this.encoder = encoder;

		if (await this.configureFirstSupported(encoder, encoderCandidates)) {
			return true;
		}

		throw new Error(
			`Video encoding not supported on this system. ` +
				`Tried encoder paths: ${encoderCandidates
					.map((candidate) => `${candidate.codec}/${candidate.hardwareAcceleration}`)
					.join(", ")} at ${this.config.width}x${this.config.height}. ` +
				`Your browser or hardware may not support H.264 encoding at this resolution. ` +
				`Try exporting at a lower quality setting.`,
		);
	}

	/** The writes in flight are the native path's; WebCodecs has its own queue limit. */
	applyBackpressure(): number {
		return 1;
	}

	/** Opens the MP4 muxer, with an audio track when WebCodecs encodes the audio too. */
	async prepare({ audio }: EncodeSinkContext): Promise<void> {
		const hasAudioTrack =
			audio.nativeAudioPlan.audioMode !== "none" && !audio.shouldUseFfmpegAudioFallback;
		this.muxer = new VideoMuxer(
			{
				...this.config,
				videoCodec: getVideoCodecFamily(this.encoderCodec ?? ""),
			},
			hasAudioTrack,
		);
		await this.muxer.initialize();
	}

	async encode(
		frameSource: RenderedFrameSource,
		timestamp: number,
		frameDuration: number,
		frameIndex: number,
	): Promise<void> {
		const canvas = frameSource.getCanvas();

		// @ts-expect-error - colorSpace not in TypeScript definitions but works at runtime
		const exportFrame = new VideoFrame(canvas, {
			timestamp,
			duration: frameDuration,
			colorSpace: EXPORT_CANVAS_COLOR_SPACE,
		});

		while (this.encoder && this.encodeBacklog >= this.queueLimit && !this.run.cancelled) {
			const encodeWaitStartedAt = nowMs();
			this.metrics.encodeWaitEvents++;
			await this.capacity.wait();
			this.metrics.encodeWaitTimeMs += nowMs() - encodeWaitStartedAt;
		}

		try {
			if (this.encoder?.state === "configured") {
				this.recordQueuePeak(this.encoder);
				this.encodeQueue++;
				this.encoder.encode(exportFrame, {
					keyFrame: frameIndex % Math.max(this.keyFrameInterval, 1) === 0,
				});
				this.recordQueuePeak(this.encoder);
			} else {
				console.warn(
					`[Frame ${frameIndex}] Encoder not ready! State: ${this.encoder?.state}`,
				);
			}
		} finally {
			exportFrame.close();
		}
	}

	/**
	 * Flushes the video into the muxer, muxes the audio (WebCodecs, or FFmpeg afterwards) and
	 * finalizes the MP4.
	 */
	async finish({
		streamingDecoder,
		totalFrames,
		audio: audioDecision,
		audioPipeline: audio,
		progress,
	}: EncodeSinkContext): Promise<ExportResult> {
		const stageStartedAt = nowMs();
		await this.flushVideo(progress, totalFrames);

		// Surface muxing errors before proceeding with finalization
		if (this.run.encoderError) {
			throw this.run.encoderError;
		}

		const muxesWebCodecsAudio =
			audioDecision.nativeAudioPlan.audioMode !== "none" &&
			!audioDecision.shouldUseFfmpegAudioFallback;
		if (muxesWebCodecsAudio && !this.run.cancelled) {
			await audio.muxIntoWebCodecs(
				streamingDecoder.getDemuxer(),
				this.videoMuxer,
				totalFrames,
			);
		}

		progress.reportFinalizing(totalFrames, 99);
		const muxerResult = await this.finalizeMuxer(progress, muxesWebCodecsAudio);

		if (audioDecision.shouldUseFfmpegAudioFallback) {
			return this.finishWithFfmpegAudio(muxerResult, audioDecision, audio, stageStartedAt);
		}

		this.metrics.finalizationTimeMs = nowMs() - stageStartedAt;
		if (muxerResult.mode === "stream") {
			return {
				success: true,
				tempFilePath: muxerResult.tempFilePath,
				metrics: this.metrics.build(),
			};
		}
		return {
			success: true,
			blob: muxerResult.blob,
			metrics: this.metrics.build(),
		};
	}

	/** The frame loop stops at the next frame; `abort` releases the encoder afterwards. */
	cancel(): void {
		// The encoder stays open until the attempt cleans up.
	}

	abort(): void {
		if (this.encoder) {
			try {
				if (this.encoder.state !== "closed") {
					this.encoder.close();
				}
			} catch (error) {
				console.warn("Error closing encoder:", error);
			}
		}
		this.encoder = null;
		this.encodeQueue = 0;
		this.pendingMuxing = Promise.resolve();
		this.chunkCount = 0;
		this.videoDescription = undefined;
		this.videoColorSpace = undefined;
		this.queueLimit = 0;
		this.keyFrameInterval = 0;
		this.encoderCodec = null;

		if (this.muxer) {
			try {
				this.muxer.destroy();
			} catch (e) {
				console.warn("Error destroying muxer:", e);
			}
		}
		this.muxer = null;
	}

	/** Flushes the encoder and waits for every chunk to reach the muxer. */
	private async flushVideo(progress: ExportProgressReporter, totalFrames: number): Promise<void> {
		const encoder = this.encoder;
		if (encoder?.state === "configured") {
			progress.reportFinalizing(totalFrames, 97);
			await this.metrics.measureFinalizationStage("encoderFlushMs", async () => {
				await progress.awaitStage(encoder.flush(), "encoder flush");
			});
		}

		progress.reportFinalizing(totalFrames, 98);
		await this.metrics.measureFinalizationStage("queuedMuxingMs", async () => {
			await progress.awaitStage(this.pendingMuxing, "muxing queued video chunks");
		});
	}

	/** Writes the MP4's index; the audio workload when the muxer holds an audio track. */
	private finalizeMuxer(
		progress: ExportProgressReporter,
		withAudio: boolean,
	): Promise<MuxerFinalizeResult> {
		const muxer = this.videoMuxer;
		return this.metrics.measureFinalizationStage("muxerFinalizeMs", async () =>
			progress.awaitStage(
				muxer.finalize(),
				"muxer finalization",
				withAudio ? "audio" : "default",
			),
		);
	}

	private async finishWithFfmpegAudio(
		muxerResult: MuxerFinalizeResult,
		audioDecision: ExportAudioDecision,
		audio: ExportAudioPipeline,
		stageStartedAt: number,
	): Promise<ExportResult> {
		console.warn(
			audioDecision.shouldUsePitchPreservingFfmpegAudio
				? "[VideoExporter] Using FFmpeg audio muxing for pitch-preserving speed edits."
				: "[VideoExporter] Browser AAC encoding is unavailable; falling back to FFmpeg audio muxing.",
		);
		const muxedResult = await audio.muxWithFfmpeg(muxerResult, audioDecision.nativeAudioPlan);
		this.metrics.finalizationTimeMs = nowMs() - stageStartedAt;
		if (!muxedResult.success || (!muxedResult.blob && !muxedResult.tempFilePath)) {
			return {
				success: false,
				error: muxedResult.error || "Failed to mux audio with FFmpeg",
				metrics: this.metrics.build(),
			};
		}

		return {
			success: true,
			blob: muxedResult.blob,
			tempFilePath: muxedResult.tempFilePath,
			metrics: muxedResult.metrics ?? this.metrics.build(),
		};
	}

	private getEncoderCandidates(): SupportedMp4EncoderPath[] {
		const h264Candidates = getOrderedSupportedMp4EncoderCandidates({
			codec: this.config.codec,
			preferredEncoderPath: this.config.preferredEncoderPath,
		});
		if (this.config.videoCodec !== "hevc") {
			return h264Candidates;
		}

		// HEVC is opt-in; keep the H.264 candidates as the fallback when it is unavailable.
		const hevcCodec = getHevcMp4Codec(
			this.config.width,
			this.config.height,
			this.config.frameRate,
		);
		return [
			{ codec: hevcCodec, hardwareAcceleration: "prefer-hardware" },
			{ codec: hevcCodec, hardwareAcceleration: "prefer-software" },
			...h264Candidates,
		];
	}

	private recordQueuePeak(encoder: VideoEncoder): void {
		this.metrics.peakEncodeQueueSize = Math.max(
			this.metrics.peakEncodeQueueSize,
			encoder.encodeQueueSize,
			this.encodeQueue,
		);
	}

	private async configureFirstSupported(
		encoder: VideoEncoder,
		encoderCandidates: SupportedMp4EncoderPath[],
	): Promise<SupportedMp4EncoderPath | null> {
		const baseConfig: Omit<
			VideoEncoderConfig,
			"codec" | "hardwareAcceleration" | "latencyMode"
		> = {
			width: this.config.width,
			height: this.config.height,
			bitrate: this.config.bitrate,
			framerate: this.config.frameRate,
			bitrateMode: "variable",
		};

		for (const candidate of encoderCandidates) {
			for (const latencyMode of WEBCODECS_LATENCY_MODE_PREFERENCES) {
				const config: VideoEncoderConfig = {
					...baseConfig,
					codec: candidate.codec,
					hardwareAcceleration: candidate.hardwareAcceleration,
					latencyMode,
				};
				const support = await VideoEncoder.isConfigSupported(config);
				if (support.supported) {
					this.encoderCodec = candidate.codec;
					this.metrics.encodeBackend = "webcodecs";
					this.metrics.encoderName = `${candidate.codec}/${candidate.hardwareAcceleration}/${latencyMode}`;
					console.log(
						`[VideoExporter] Using ${candidate.hardwareAcceleration} ${latencyMode} encoder path with codec ${candidate.codec}`,
					);
					encoder.configure(config);
					return candidate;
				}

				console.warn(
					`[VideoExporter] Encoder path ${candidate.codec}/${candidate.hardwareAcceleration}/${latencyMode} is not supported (${this.config.width}x${this.config.height}), trying next...`,
				);
			}
		}
		return null;
	}

	/** Streams encoded chunks to the muxer in order, without keeping a growing promise list. */
	private handleEncodedChunk(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void {
		// Capture decoder config metadata from encoder output
		if (meta?.decoderConfig?.description && !this.videoDescription) {
			const desc = meta.decoderConfig.description;
			this.videoDescription = ArrayBuffer.isView(desc)
				? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength)
				: new Uint8Array(desc);
		}
		// Capture colorSpace from encoder metadata if provided
		if (meta?.decoderConfig?.colorSpace && !this.videoColorSpace) {
			this.videoColorSpace = meta.decoderConfig.colorSpace;
		}

		const isFirstChunk = this.chunkCount === 0;
		this.chunkCount++;

		this.pendingMuxing = this.pendingMuxing.then(() =>
			this.muxChunk(chunk, meta, isFirstChunk),
		);
		this.encodeQueue--;
		this.capacity.notify();
	}

	private async muxChunk(
		chunk: EncodedVideoChunk,
		meta: EncodedVideoChunkMetadata | undefined,
		isFirstChunk: boolean,
	): Promise<void> {
		try {
			if (isFirstChunk && this.videoDescription) {
				// Add decoder config for the first chunk
				const metadata: EncodedVideoChunkMetadata = {
					decoderConfig: {
						codec: this.encoderCodec ?? (this.config.codec || "avc1.640033"),
						codedWidth: this.config.width,
						codedHeight: this.config.height,
						description: this.videoDescription,
						colorSpace: this.videoColorSpace || ENCODED_H264_COLOR_SPACE_FALLBACK,
					},
				};

				await this.videoMuxer.addVideoChunk(chunk, metadata);
			} else {
				await this.videoMuxer.addVideoChunk(chunk, meta);
			}
		} catch (error) {
			console.error("Muxing error:", error);
			const muxingError = error instanceof Error ? error : new Error(String(error));
			this.run.encoderError ??= muxingError;
			this.run.cancelled = true;
		}
	}
}
