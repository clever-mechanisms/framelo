import { type DecodedVideoInfo, getDecodedFrameTimelineOffsetUs } from "./streamingDecoderSupport";
import { segmentFrameCount, segmentSourceTime, type VideoSegment } from "./videoTimelineSegments";

export type OnFrameCallback = (
	frame: VideoFrame,
	exportTimestampUs: number,
	sourceTimestampMs: number,
	cursorTimestampMs: number,
) => Promise<void>;

/** The decode state the resampler reads: whether the export stopped, and the source timing. */
interface ResampleContext {
	readonly cancelled: boolean;
	readonly metadata: DecodedVideoInfo;
}

const SEGMENT_EPSILON_SEC = 0.001;

/**
 * Routes decoded frames into the output segments by timestamp and delivers them with VFR→CFR
 * resampling: every output frame shows the decoded frame nearest to its source time.
 */
export class SegmentFrameResampler {
	private readonly segmentOutputFrameCounts: number[];
	readonly expectedOutputFrames: number;
	private readonly frameDurationUs: number;
	private outputFrameIndex = 0;
	private firstDecodedFrameTimestampUs: number | null = null;
	private decodedFrameTimelineOffsetUs = 0;
	private lastFrameSec: number | null = null;
	private segmentIdx = 0;
	private segmentFrameIndex = 0;
	private heldFrame: VideoFrame | null = null;
	private heldFrameSec = 0;
	/** Decoded frame not yet closed or handed to heldFrame. */
	private incomingFrame: VideoFrame | null = null;

	constructor(
		private readonly context: ResampleContext,
		private readonly segments: VideoSegment[],
		private readonly targetFrameRate: number,
		private readonly onFrame: OnFrameCallback,
	) {
		this.segmentOutputFrameCounts = segments.map((segment) =>
			segmentFrameCount(segment, targetFrameRate),
		);
		this.expectedOutputFrames = this.segmentOutputFrameCounts.reduce(
			(sum, count) => sum + count,
			0,
		);
		this.frameDurationUs = 1_000_000 / targetFrameRate;
	}

	/** Output frames delivered so far. */
	get exportFrameIndex(): number {
		return this.outputFrameIndex;
	}

	/** Source seconds of the last decoded frame, or null before the first one. */
	get lastDecodedFrameSec(): number | null {
		return this.lastFrameSec;
	}

	/**
	 * Takes ownership of each frame `nextFrame` yields and emits the output frames that fall
	 * before it, until every segment is done, the export stops or the frames run out.
	 */
	async consume(nextFrame: () => Promise<VideoFrame | null>): Promise<void> {
		const { segments } = this;
		while (!this.context.cancelled && this.segmentIdx < segments.length) {
			const frame = await nextFrame();
			if (!frame) break;
			this.incomingFrame = frame;
			const frameTimeSec = this.resolveFrameTimeSec(frame);

			// Finalize completed segments before handling this frame.
			while (this.segmentEndsBefore(frameTimeSec)) {
				await this.drainSegment(segments[this.segmentIdx]);
				this.segmentIdx++;
				this.segmentFrameIndex = 0;
			}

			if (this.segmentIdx >= segments.length) {
				this.incomingFrame = null;
				frame.close();
				continue;
			}

			const currentSegment = segments[this.segmentIdx];

			// Keep the nearest pre-roll frame for cuts between source frames, and the first frame.
			if (frameTimeSec < currentSegment.startSec - SEGMENT_EPSILON_SEC || !this.heldFrame) {
				this.holdFrame(frame, frameTimeSec);
				continue;
			}

			// Any target timestamp before this midpoint is closer to heldFrame than current frame.
			const handoffBoundarySec = (this.heldFrameSec + frameTimeSec) / 2;
			while (
				!this.context.cancelled &&
				this.hasTargetBefore(currentSegment, handoffBoundarySec)
			) {
				await this.emitHeldFrameForTarget(currentSegment);
			}

			this.holdFrame(frame, frameTimeSec);
		}
	}

	/** Flush remaining output frames for the last decoded frame. */
	async flushHeldFrame(): Promise<void> {
		const { segments } = this;
		if (!this.heldFrame || this.segmentIdx >= segments.length) return;
		while (!this.context.cancelled && this.segmentIdx < segments.length) {
			const segment = segments[this.segmentIdx];
			if (this.heldFrameSec < segment.startSec - SEGMENT_EPSILON_SEC) {
				break;
			}

			await this.drainSegment(segment);

			this.segmentIdx++;
			this.segmentFrameIndex = 0;
			if (
				this.segmentIdx < segments.length &&
				this.heldFrameSec < segments[this.segmentIdx].startSec - SEGMENT_EPSILON_SEC
			) {
				break;
			}
		}
	}

	/** Closes the frames this resampler still owns. */
	release(): void {
		this.incomingFrame?.close();
		this.incomingFrame = null;
		this.heldFrame?.close();
		this.heldFrame = null;
	}

	/** Seconds of `frame` on the source timeline, never before the previous decoded frame. */
	private resolveFrameTimeSec(frame: VideoFrame): number {
		if (this.firstDecodedFrameTimestampUs === null) {
			this.firstDecodedFrameTimestampUs = frame.timestamp;
			this.decodedFrameTimelineOffsetUs = getDecodedFrameTimelineOffsetUs(
				this.firstDecodedFrameTimestampUs,
				this.context.metadata,
			);
		}

		const normalizedFrameTimeSec = Math.max(
			0,
			(frame.timestamp -
				this.firstDecodedFrameTimestampUs +
				this.decodedFrameTimelineOffsetUs) /
				1_000_000,
		);
		const frameTimeSec: number =
			this.lastFrameSec === null
				? normalizedFrameTimeSec
				: Math.max(this.lastFrameSec, normalizedFrameTimeSec);
		this.lastFrameSec = frameTimeSec;
		return frameTimeSec;
	}

	/** Whether the current segment ends at or before `frameTimeSec`. */
	private segmentEndsBefore(frameTimeSec: number): boolean {
		return (
			this.segmentIdx < this.segments.length &&
			frameTimeSec >= this.segments[this.segmentIdx].endSec - SEGMENT_EPSILON_SEC
		);
	}

	/** Whether the segment's next output frame falls at or before `boundarySec`. */
	private hasTargetBefore(segment: VideoSegment, boundarySec: number): boolean {
		if (this.segmentFrameIndex >= this.segmentOutputFrameCounts[this.segmentIdx]) {
			return false;
		}
		const sourceTimeSec = segmentSourceTime(
			segment,
			this.segmentFrameIndex,
			this.targetFrameRate,
		);
		if (sourceTimeSec > boundarySec) {
			return false;
		}
		return true;
	}

	/** Closes the held frame (if any) and holds `frame` instead. */
	private holdFrame(frame: VideoFrame, frameTimeSec: number): void {
		this.heldFrame?.close();
		this.heldFrame = frame;
		this.incomingFrame = null;
		this.heldFrameSec = frameTimeSec;
	}

	private async emitHeldFrameForTarget(segment: VideoSegment): Promise<boolean> {
		if (!this.heldFrame) return false;
		const outputFrameCount = this.segmentOutputFrameCounts[this.segmentIdx];
		if (this.segmentFrameIndex >= outputFrameCount) return false;

		const sourceTimeSec = segmentSourceTime(
			segment,
			this.segmentFrameIndex,
			this.targetFrameRate,
		);

		const sourceTimestampMs = sourceTimeSec * 1000;
		await this.onFrame(
			this.heldFrame,
			(segment.outputStartSec === undefined
				? this.outputFrameIndex
				: Math.ceil(segment.outputStartSec * this.targetFrameRate) +
					this.segmentFrameIndex) * this.frameDurationUs,
			sourceTimestampMs,
			sourceTimestampMs,
		);
		this.segmentFrameIndex++;
		this.outputFrameIndex++;
		return true;
	}

	/** Emits the held frame for every output frame left in `segment`. */
	private async drainSegment(segment: VideoSegment): Promise<void> {
		while (!this.context.cancelled && (await this.emitHeldFrameForTarget(segment))) {
			// Keep emitting remaining output frames for this segment from the last known frame.
		}
	}
}
