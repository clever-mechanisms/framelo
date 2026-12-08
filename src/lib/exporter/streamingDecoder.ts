import type { WebDemuxer, WebMediaInfo } from "web-demuxer";
import { getEffectiveVideoStreamDurationSeconds } from "@/lib/mediaTiming";
import {
	type ClipRegion,
	findClipAtTimelineTime,
	getTimelineDurationMs,
	type TrimRegion,
} from "@/lib/scene/model/clips";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import {
	createFallbackDemuxerSource,
	loadIntoNewWebDemuxer,
	resolveMediaResourceUrl,
} from "./localMediaSource";
import { decodeVideoStream } from "./streamingDecodePipeline";
import {
	buildClipDecodeRuns,
	computeVideoSegments,
	splitVideoSegmentsBySpeed,
} from "./videoTimelineSegments";

const DEFAULT_MAX_DECODE_QUEUE = 12;
const DEFAULT_MAX_PENDING_FRAMES = 32;

import type { DecodedVideoInfo } from "./streamingDecoderSupport";

export {
	buildVideoDecodeFailure,
	type DecodedVideoInfo,
	getDecodedFrameStartupOffsetUs,
	getDecodedFrameTimelineOffsetUs,
	getVideoDecodeFailureCode,
	preserveFirstVideoDecodeFailure,
} from "./streamingDecoderSupport";

interface StreamingVideoDecoderLoadOptions {
	useFallbackMediaSource?: boolean;
}

/** Decoder retains ownership of the VideoFrame and closes it after use. */
type OnFrameCallback = (
	frame: VideoFrame | null,
	exportTimestampUs: number,
	sourceTimestampMs: number,
	cursorTimestampMs: number,
) => Promise<void>;

function finiteNumberOr<T extends number | undefined>(value: unknown, fallback: T): number | T {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** An `avg_frame_rate` such as "30000/1001" as frames per second; 60 when unusable. */
function parseAverageFrameRate(avgFrameRate: string | undefined): number {
	if (!avgFrameRate) return 60;
	const parts = avgFrameRate.split("/");
	if (parts.length !== 2) return 60;
	const num = Number.parseInt(parts[0], 10);
	const den = Number.parseInt(parts[1], 10);
	return den > 0 && num > 0 ? num / den : 60;
}

function buildDecodedVideoInfo(mediaInfo: WebMediaInfo): DecodedVideoInfo {
	const videoStream = mediaInfo.streams.find((s) => s.codec_type_string === "video");
	const audioStream = mediaInfo.streams.find((s) => s.codec_type_string === "audio");
	const mediaStartTime = finiteNumberOr(mediaInfo.start_time, 0);
	const streamStartTime = finiteNumberOr(videoStream?.start_time, mediaStartTime);

	return {
		width: videoStream?.width || 1920,
		height: videoStream?.height || 1080,
		duration: mediaInfo.duration,
		mediaStartTime,
		streamStartTime,
		streamDuration: finiteNumberOr(videoStream?.duration, undefined),
		frameRate: parseAverageFrameRate(videoStream?.avg_frame_rate),
		codec: videoStream?.codec_string || "unknown",
		hasAudio: !!audioStream,
		audioCodec: audioStream?.codec_string,
		audioSampleRate:
			typeof audioStream?.sample_rate === "string"
				? Number.parseInt(audioStream.sample_rate, 10)
				: undefined,
	};
}

/** The decoder state `decodeVideoStream` reads and replaces while it runs. */
interface DecodeLoopState {
	cancelled: boolean;
	decoder: VideoDecoder | null;
	/** Set while an attempt runs; cancel()/destroy() call it to wake any waits on the decoder. */
	wake: (() => void) | null;
}

/**
 * Decodes video frames via web-demuxer + VideoDecoder in a single forward pass.
 * Way faster than seeking an HTMLVideoElement per frame.
 *
 * Frames in trimmed regions are decoded (needed for P/B-frame state) but discarded.
 * Kept frames are resampled to the target frame rate in a streaming pass.
 */
export class StreamingVideoDecoder {
	private demuxer: WebDemuxer | null = null;
	private readonly loop: DecodeLoopState = { cancelled: false, decoder: null, wake: null };
	private metadata: DecodedVideoInfo | null = null;
	private readonly pendingFrames: VideoFrame[] = [];
	private readonly maxDecodeQueue: number;
	private readonly maxPendingFrames: number;

	constructor(options?: {
		maxDecodeQueue?: number;
		maxPendingFrames?: number;
	}) {
		this.maxDecodeQueue = Math.max(
			1,
			Math.floor(options?.maxDecodeQueue ?? DEFAULT_MAX_DECODE_QUEUE),
		);
		this.maxPendingFrames = Math.max(
			1,
			Math.floor(options?.maxPendingFrames ?? DEFAULT_MAX_PENDING_FRAMES),
		);
	}

	async loadMetadata(
		videoUrl: string,
		options: StreamingVideoDecoderLoadOptions = {},
	): Promise<DecodedVideoInfo> {
		this.releaseDecoderAndDemuxer();
		const mediaInfo = await this.loadMediaInfo(videoUrl, options);
		this.metadata = buildDecodedVideoInfo(mediaInfo);
		return this.metadata;
	}

	/** Loads the media into a new demuxer, retrying with a fresh media source on failure. */
	private async loadMediaInfo(
		videoUrl: string,
		options: StreamingVideoDecoderLoadOptions,
	): Promise<WebMediaInfo> {
		const resourceUrl = await resolveMediaResourceUrl(videoUrl);

		const loadMediaInfo = (source: string | File) =>
			loadIntoNewWebDemuxer(source, (demuxer) => {
				this.demuxer = demuxer;
			});

		if (options.useFallbackMediaSource) {
			return loadMediaInfo(await createFallbackDemuxerSource(videoUrl));
		}
		try {
			return await loadMediaInfo(resourceUrl);
		} catch (error) {
			console.warn(
				"[StreamingVideoDecoder] Direct source load failed, retrying with a fresh media source:",
				error,
			);
			const currentDemuxer = this.demuxer;
			if (currentDemuxer) {
				try {
					(currentDemuxer as unknown as { destroy: () => void }).destroy();
				} catch {
					// Ignore cleanup errors before fallback re-init.
				}
			}
			return loadMediaInfo(await createFallbackDemuxerSource(videoUrl));
		}
	}

	/** Closes the decoder and destroys the demuxer, ignoring cleanup errors. */
	private releaseDecoderAndDemuxer(): void {
		if (this.loop.decoder) {
			try {
				if (this.loop.decoder.state === "configured") {
					this.loop.decoder.close();
				}
			} catch {
				// Ignore cleanup errors.
			}
			this.loop.decoder = null;
		}

		if (this.demuxer) {
			try {
				this.demuxer.destroy();
			} catch {
				// Ignore cleanup errors.
			}
			this.demuxer = null;
		}
	}

	async decodeAll(
		targetFrameRate: number,
		trimRegions: TrimRegion[] | undefined,
		speedRegions: SpeedRegion[] | undefined,
		onFrame: OnFrameCallback,
		clipRegions?: ClipRegion[],
	): Promise<void> {
		if (!this.demuxer || !this.metadata) {
			throw new Error("Must call loadMetadata() before decodeAll()");
		}

		const { loop } = this;
		const context = {
			demuxer: this.demuxer,
			metadata: this.metadata,
			pendingFrames: this.pendingFrames,
			maxDecodeQueue: this.maxDecodeQueue,
			maxPendingFrames: this.maxPendingFrames,
			get cancelled() {
				return loop.cancelled;
			},
			get decoder() {
				return loop.decoder;
			},
			set decoder(value) {
				loop.decoder = value;
			},
			get wake() {
				return loop.wake;
			},
			set wake(value) {
				loop.wake = value;
			},
		};
		if (!clipRegions) {
			await decodeVideoStream(context, targetFrameRate, trimRegions, speedRegions, onFrame);
			return;
		}
		let nextFrame = 0;
		const emitGapsUntil = async (endFrame: number) => {
			while (!loop.cancelled && nextFrame < endFrame) {
				if (findClipAtTimelineTime((nextFrame * 1000) / targetFrameRate, clipRegions)) {
					throw new Error(`Missing decoded clip frame at output frame ${nextFrame}`);
				}
				await onFrame(null, (nextFrame * 1_000_000) / targetFrameRate, 0, 0);
				nextFrame++;
			}
		};
		for (const run of buildClipDecodeRuns(clipRegions)) {
			if (loop.cancelled) break;
			await decodeVideoStream(
				context,
				targetFrameRate,
				undefined,
				undefined,
				async (frame, timestamp, source, cursor) => {
					await emitGapsUntil(Math.round((timestamp * targetFrameRate) / 1_000_000));
					if (loop.cancelled) return;
					await onFrame(frame, timestamp, source, cursor);
					nextFrame++;
				},
				run,
			);
		}
		await emitGapsUntil(
			Math.ceil(
				this.getEffectiveDuration(undefined, undefined, clipRegions) * targetFrameRate,
			),
		);
	}

	getEffectiveDuration(
		trimRegions?: TrimRegion[],
		speedRegions?: SpeedRegion[],
		clipRegions?: ClipRegion[],
	): number {
		if (!this.metadata) throw new Error("Must call loadMetadata() first");
		if (clipRegions)
			return getTimelineDurationMs(clipRegions, this.metadata.duration * 1000) / 1000;
		const trimSegments = computeVideoSegments(
			getEffectiveVideoStreamDurationSeconds({
				duration: this.metadata.duration,
				streamDuration: this.metadata.streamDuration,
			}),
			trimRegions,
		);
		const speedSegments = splitVideoSegmentsBySpeed(trimSegments, speedRegions);
		return speedSegments.reduce((sum, seg) => sum + (seg.endSec - seg.startSec) / seg.speed, 0);
	}

	cancel(): void {
		this.loop.cancelled = true;
		this.loop.wake?.();
	}

	getDemuxer() {
		return this.demuxer;
	}

	destroy(): void {
		this.loop.cancelled = true;
		// Closing the decoder stops its callbacks, so wake the decode loop before it would wait forever.
		this.loop.wake?.();

		this.releaseDecoderAndDemuxer();

		for (const frame of this.pendingFrames) {
			try {
				frame.close();
			} catch {
				/* ignore */
			}
		}
		this.pendingFrames.length = 0;
	}
}
