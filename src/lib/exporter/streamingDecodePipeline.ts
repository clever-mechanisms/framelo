import type { WebDemuxer } from "web-demuxer";
import { getEffectiveVideoStreamDurationSeconds } from "@/lib/mediaTiming";
import type { TrimRegion } from "@/lib/scene/model/clips";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { CapacityWaiters } from "./capacityWaiters";
import { type OnFrameCallback, SegmentFrameResampler } from "./segmentFrameResampler";
import {
	buildVideoDecodeFailure,
	buildVideoDecodeRecoveryFailure,
	type DecodedVideoInfo,
	preserveFirstVideoDecodeFailure,
	type VideoDecodeFailureContext,
} from "./streamingDecoderSupport";
import {
	computeVideoSegments,
	splitVideoSegmentsBySpeed,
	type VideoSegment,
} from "./videoTimelineSegments";

interface StreamingDecodeContext {
	demuxer: WebDemuxer;
	decoder: VideoDecoder | null;
	readonly cancelled: boolean;
	readonly metadata: DecodedVideoInfo;
	pendingFrames: VideoFrame[];
	readonly maxDecodeQueue: number;
	readonly maxPendingFrames: number;
	/** Set while an attempt runs; cancel()/destroy() call it to wake any waits on the decoder. */
	wake: (() => void) | null;
}

const STARTUP_STABILIZATION_SECONDS = 1.25;
const STARTUP_MAX_DECODE_QUEUE = 12;
const STARTUP_MAX_PENDING_FRAMES = 28;

export async function decodeVideoStream(
	context: StreamingDecodeContext,
	targetFrameRate: number,
	trimRegions: TrimRegion[] | undefined,
	speedRegions: SpeedRegion[] | undefined,
	onFrame: OnFrameCallback,
	segmentsOverride?: VideoSegment[],
): Promise<void> {
	let emittedFrames = 0;
	try {
		await decodeVideoStreamAttempt(
			context,
			targetFrameRate,
			trimRegions,
			speedRegions,
			async (...args) => {
				await onFrame(...args);
				emittedFrames++;
			},
			segmentsOverride,
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const codec = context.metadata.codec.toLowerCase();
		// Only retry failures that completed the decode-error cleanup. Configuration
		// and renderer/encoder callback failures must propagate without replay.
		if (
			context.cancelled ||
			context.decoder !== null ||
			codec.includes("av01") ||
			codec.includes("av1") ||
			!/^\[VIDEO_DECODE_ENCODING_ERROR\]|^\[VIDEO_DECODER_RESOURCE_EXHAUSTED\]/.test(message)
		) {
			throw error;
		}
		console.warn(
			"[StreamingVideoDecoder] Decoder failed; replaying with software decoding",
			error,
		);
		// Replay from a keyframe to rebuild decoder state. Output already handed to
		// the renderer/encoder must not be submitted again.
		let replayedFrames = 0;
		try {
			await decodeVideoStreamAttempt(
				context,
				targetFrameRate,
				trimRegions,
				speedRegions,
				async (...args) => {
					if (replayedFrames++ < emittedFrames) return;
					await onFrame(...args);
				},
				segmentsOverride,
				true,
			);
		} catch (softwareError) {
			const softwareMessage =
				softwareError instanceof Error ? softwareError.message : String(softwareError);
			if (!/^\[VIDEO_(?:DECODE|DECODER|CODEC)_/.test(softwareMessage)) throw softwareError;
			throw buildVideoDecodeRecoveryFailure(error, softwareError);
		}
	}
}

/**
 * Executes a single streaming video decode attempt, feeding chunks into WebCodecs VideoDecoder with backpressure.
 */
async function decodeVideoStreamAttempt(
	context: StreamingDecodeContext,

	targetFrameRate: number,
	trimRegions: TrimRegion[] | undefined,
	speedRegions: SpeedRegion[] | undefined,
	onFrame: OnFrameCallback,
	segmentsOverride?: VideoSegment[],
	forceSoftwareDecode = false,
): Promise<void> {
	if (!context.demuxer || !context.metadata) {
		throw new Error("Must call loadMetadata() before decodeAll()");
	}

	const decoderConfig = await context.demuxer.getDecoderConfig("video");
	const codec = context.metadata.codec.toLowerCase();
	const shouldPreferSoftwareDecode =
		forceSoftwareDecode || codec.includes("av01") || codec.includes("av1");
	const effectiveVideoDuration = getEffectiveVideoStreamDurationSeconds({
		duration: context.metadata.duration,
		streamDuration: context.metadata.streamDuration,
	});
	const segments =
		segmentsOverride ??
		splitVideoSegmentsBySpeed(
			computeVideoSegments(effectiveVideoDuration, trimRegions),
			speedRegions,
		);
	const startupFrameBudget = getStartupFrameBudget(targetFrameRate);
	console.log(
		`[StreamingVideoDecoder] Startup-safe decode backpressure active for first ${STARTUP_STABILIZATION_SECONDS}s (${startupFrameBudget} frames)`,
	);

	const preferredDecoderConfig = shouldPreferSoftwareDecode
		? {
				...decoderConfig,
				hardwareAcceleration: "prefer-software" as const,
			}
		: decoderConfig;
	const attempt = new VideoDecodeAttempt(
		context,
		targetFrameRate,
		segments,
		onFrame,
		preferredDecoderConfig,
	);
	attempt.configureDecoder(decoderConfig, shouldPreferSoftwareDecode && !forceSoftwareDecode);
	await attempt.run();
}

function getStartupFrameBudget(targetFrameRate: number): number {
	return Math.max(1, Math.round(targetFrameRate * STARTUP_STABILIZATION_SECONDS));
}

/**
 * One decode attempt: the decoder callbacks, the chunk feeder and the frame consumer share
 * this state. Decoded frames go to the segment resampler, which delivers the output frames.
 */
class VideoDecodeAttempt {
	private readonly resampler: SegmentFrameResampler;
	private readonly startupFrameBudget: number;
	private readonly backpressure = new CapacityWaiters();
	/** Async frame queue — decoder pushes, consumer pulls. */
	private readonly pendingFrames: VideoFrame[];
	private loggedSteadyStateBackpressure = false;
	private frameResolve: ((frame: VideoFrame | null) => void) | null = null;
	private decodeError: Error | null = null;
	private decodeDone = false;
	private submittedChunkCount = 0;
	private lastSubmittedChunk: EncodedVideoChunk | undefined;
	private lastSubmittedChunkIndex: number | undefined;
	private activeDecoderConfig: VideoDecoderConfig;
	private readerCancelled = false;
	/** Hands the resampler the next decoded frame; bound once per attempt. */
	private readonly nextFrame = () => this.getNextFrame();

	constructor(
		private readonly context: StreamingDecodeContext,
		targetFrameRate: number,
		private readonly segments: VideoSegment[],
		onFrame: OnFrameCallback,
		preferredDecoderConfig: VideoDecoderConfig,
	) {
		this.resampler = new SegmentFrameResampler(context, segments, targetFrameRate, onFrame);
		this.startupFrameBudget = getStartupFrameBudget(targetFrameRate);
		context.pendingFrames.length = 0;
		this.pendingFrames = context.pendingFrames;
		this.activeDecoderConfig = preferredDecoderConfig;
	}

	/**
	 * Creates and configures the decoder with the preferred config; with `canFallBack`, retries
	 * with `decoderConfig` when the preferred (software) config is rejected.
	 */
	configureDecoder(decoderConfig: VideoDecoderConfig, canFallBack: boolean): void {
		const preferredDecoderConfig = this.activeDecoderConfig;
		const decoder = new VideoDecoder({
			output: (frame: VideoFrame) => {
				this.acceptDecodedFrame(frame);
			},
			error: (e: DOMException) => {
				this.recordFirstDecodeError(e);
				this.releaseWaitingConsumer();
				this.backpressure.notify();
			},
		});
		this.context.decoder = decoder;
		try {
			decoder.configure(preferredDecoderConfig);
		} catch (error) {
			if (!canFallBack) {
				throw buildVideoDecodeFailure(error, this.getDecoderFailureContext());
			}
			// Fall back to default decoder config if software preference is unsupported.
			this.activeDecoderConfig = decoderConfig;
			try {
				decoder.configure(decoderConfig);
			} catch (fallbackError) {
				throw buildVideoDecodeFailure(fallbackError, this.getDecoderFailureContext());
			}
		}
	}

	async run(): Promise<void> {
		const { context } = this;
		// One forward stream through the whole file.
		// Pass explicit range because some containers are truncated when no end is provided.
		const readEndSec =
			Math.max(
				context.metadata.duration + (context.metadata.mediaStartTime ?? 0),
				(context.metadata.streamDuration ?? context.metadata.duration) +
					(context.metadata.streamStartTime ?? context.metadata.mediaStartTime ?? 0),
			) + 0.5;
		const reader = context.demuxer.read("video", 0, readEndSec).getReader();
		context.wake = () => {
			this.releaseWaitingConsumer();
			this.backpressure.notify();
		};

		// Feed chunks to decoder in background with backpressure
		const feedPromise = this.feedChunks(reader);

		// If onFrame throws (render/encode failure), still release frames, stop the reader
		// and unblock the feeder so the error propagates without leaks or a hung feedPromise.
		try {
			await this.consumeFrames();
		} finally {
			await this.releaseAfterConsume(reader, feedPromise);
		}

		if (context.decoder?.state === "configured") {
			context.decoder.close();
		}
		context.decoder = null;

		this.throwIfFailedOrIncomplete();
	}

	private getDecoderFailureContext(): VideoDecodeFailureContext {
		return {
			decoderConfig: this.activeDecoderConfig,
			sourceMetadata: this.context.metadata ?? undefined,
			chunkIndex: this.lastSubmittedChunkIndex,
			chunk: this.lastSubmittedChunk,
			decoderState: this.context.decoder?.state,
			decodeQueueSize: this.context.decoder?.decodeQueueSize,
		};
	}

	private recordFirstDecodeError(error: unknown): void {
		this.decodeError = preserveFirstVideoDecodeFailure(
			this.decodeError,
			error,
			this.getDecoderFailureContext(),
		);
	}

	private acceptDecodedFrame(frame: VideoFrame): void {
		if (this.frameResolve) {
			const resolve = this.frameResolve;
			this.frameResolve = null;
			resolve(frame);
		} else {
			this.pendingFrames.push(frame);
		}
		this.backpressure.notify();
	}

	/** Hands null to a consumer waiting in `getNextFrame`, if any. */
	private releaseWaitingConsumer(): void {
		if (this.frameResolve) {
			const resolve = this.frameResolve;
			this.frameResolve = null;
			resolve(null);
		}
	}

	private getNextFrame(): Promise<VideoFrame | null> {
		if (this.decodeError) return Promise.resolve(null);
		if (this.pendingFrames.length > 0) {
			const frame = this.pendingFrames.shift()!;
			this.backpressure.notify();
			return Promise.resolve(frame);
		}
		if (this.decodeDone) return Promise.resolve(null);
		return new Promise((resolve) => {
			this.frameResolve = resolve;
		});
	}

	private shouldStopFeeding(): boolean {
		return this.context.cancelled || this.decodeError !== null || this.readerCancelled;
	}

	private logSteadyStateBackpressureOnce(): void {
		if (
			!this.loggedSteadyStateBackpressure &&
			this.resampler.exportFrameIndex >= this.startupFrameBudget
		) {
			this.loggedSteadyStateBackpressure = true;
			console.log("[StreamingVideoDecoder] Switched to steady-state decode backpressure");
		}
	}

	private getDecodeQueueLimit(): number {
		return this.resampler.exportFrameIndex < this.startupFrameBudget
			? Math.min(this.context.maxDecodeQueue, STARTUP_MAX_DECODE_QUEUE)
			: this.context.maxDecodeQueue;
	}

	private getPendingFrameLimit(): number {
		return this.resampler.exportFrameIndex < this.startupFrameBudget
			? Math.min(this.context.maxPendingFrames, STARTUP_MAX_PENDING_FRAMES)
			: this.context.maxPendingFrames;
	}

	/** Backpressure on both decode queue and decoded frame backlog. */
	private isBackpressured(decodeQueueLimit: number, pendingFrameLimit: number): boolean {
		const { decoder } = this.context;
		return (
			!this.decodeError &&
			!this.readerCancelled &&
			decoder?.state === "configured" &&
			(decoder.decodeQueueSize > decodeQueueLimit ||
				this.pendingFrames.length > pendingFrameLimit) &&
			!this.context.cancelled
		);
	}

	private async feedChunks(
		reader: ReadableStreamDefaultReader<EncodedVideoChunk>,
	): Promise<void> {
		const { context } = this;
		try {
			while (!this.shouldStopFeeding()) {
				const { done, value: chunk } = await reader.read();
				if (done || !chunk || this.readerCancelled) break;

				this.logSteadyStateBackpressureOnce();
				const decodeQueueLimit = this.getDecodeQueueLimit();
				const pendingFrameLimit = this.getPendingFrameLimit();

				while (this.isBackpressured(decodeQueueLimit, pendingFrameLimit)) {
					await this.backpressure.wait();
				}
				if (this.shouldStopFeeding()) break;
				if (context.decoder?.state !== "configured") {
					this.recordFirstDecodeError(
						new DOMException(
							"Decoder closed before the next video chunk was submitted.",
							"InvalidStateError",
						),
					);
					break;
				}

				this.lastSubmittedChunk = chunk;
				this.lastSubmittedChunkIndex = this.submittedChunkCount;
				context.decoder.decode(chunk);
				this.submittedChunkCount++;
			}

			if (
				!context.cancelled &&
				!this.readerCancelled &&
				context.decoder!.state === "configured"
			) {
				await context.decoder!.flush();
			}
		} catch (e) {
			if (!this.readerCancelled) {
				this.recordFirstDecodeError(e);
			}
		} finally {
			this.decodeDone = true;
			this.releaseWaitingConsumer();
			this.backpressure.notify();
		}
	}

	private async consumeFrames(): Promise<void> {
		await this.resampler.consume(this.nextFrame);

		if (!this.decodeError) {
			await this.resampler.flushHeldFrame();
		}
	}

	private async releaseAfterConsume(
		reader: ReadableStreamDefaultReader<EncodedVideoChunk>,
		feedPromise: Promise<void>,
	): Promise<void> {
		this.resampler.release();

		this.readerCancelled = true;
		try {
			await reader.cancel();
		} catch {
			/* already closed */
		}
		this.backpressure.notify();

		// Drain any in-flight decoded frames already emitted before cancellation
		while (!this.decodeDone && !this.decodeError) {
			const frame = await this.getNextFrame();
			if (!frame) break;
			frame.close();
		}

		await feedPromise;
		for (const f of this.pendingFrames) f.close();
		this.pendingFrames.length = 0;
		this.context.wake = null;
	}

	private throwIfFailedOrIncomplete(): void {
		if (this.decodeError) {
			throw this.decodeError;
		}

		const { segments, resampler } = this;
		const exportFrameIndex = resampler.exportFrameIndex;
		const expectedOutputFrames = resampler.expectedOutputFrames;
		const lastDecodedFrameSec = resampler.lastDecodedFrameSec;
		const requiredEndSec = segments.at(-1)?.endSec ?? 0;
		if (
			!this.context.cancelled &&
			lastDecodedFrameSec !== null &&
			requiredEndSec - lastDecodedFrameSec > 1 &&
			exportFrameIndex < expectedOutputFrames
		) {
			throw buildVideoDecodeFailure(
				new Error(
					`Video decode ended early at ${lastDecodedFrameSec.toFixed(3)}s (needed ${requiredEndSec.toFixed(3)}s; rendered ${exportFrameIndex}/${expectedOutputFrames} frames).`,
				),
				this.getDecoderFailureContext(),
			);
		}
	}
}
