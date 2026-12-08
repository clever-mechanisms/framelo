import {
	advanceFinalizationProgress,
	type FinalizationProgressWatchdog,
	type FinalizationTimeoutWorkload,
	INITIAL_FINALIZATION_PROGRESS_STATE,
	withFinalizationTimeout,
} from "../finalizationTimeout";
import type { ExportProgress } from "../types";
import { type ExportMetricsRecorder, nowMs } from "./exportMetricsRecorder";

// Upper bound on editor progress updates while frames render (10 Hz).
const PROGRESS_EMIT_INTERVAL_MS = 100;

/** The encode queues the progress log reports; a sink leaves the ones it lacks at 0. */
export interface EncodeQueueStats {
	/** The WebCodecs encoder's own queue. */
	readonly encoderQueueSize: number;
	/** Frames handed to the WebCodecs encoder whose chunks have not come out yet. */
	readonly pendingEncodeQueue: number;
	readonly encodeBacklog: number;
	readonly nativeWriteInFlight: number;
}

export const IDLE_ENCODE_QUEUE_STATS: EncodeQueueStats = {
	encoderQueueSize: 0,
	pendingEncodeQueue: 0,
	encodeBacklog: 0,
	nativeWriteInFlight: 0,
};

/** The progress bar value: 0 while preparing, the render progress while finalizing. */
function getProgressPercentage(
	phase: ExportProgress["phase"],
	safeRenderProgress: number | undefined,
	currentFrame: number,
	totalFrames: number,
): number {
	if (phase === "preparing") return 0;
	if (phase === "finalizing") return safeRenderProgress ?? 100;
	return totalFrames > 0 ? (currentFrame / totalFrames) * 100 : 100;
}

/** `totalMs` per processed frame for the log, or undefined when nothing was measured. */
function averageIfMeasured(totalMs: number, frameCount: number): number | undefined {
	return totalMs > 0 ? Number((totalMs / frameCount).toFixed(3)) : undefined;
}

/**
 * Export progress: rate-limited updates for the editor, a throughput log once a second, and the
 * finalization watchdog that a long finalize stage keeps alive by making progress.
 */
export class ExportProgressReporter {
	private exportStartTimeMs = 0;
	private lastThroughputLogTimeMs = 0;
	private lastProgressSampleTimeMs = 0;
	private lastProgressEmitTimeMs = Number.NEGATIVE_INFINITY;
	private lastProgressSampleFrame = 0;
	private displayedRenderFps = 0;
	private activeFinalizationProgressWatchdog: FinalizationProgressWatchdog | null = null;
	private lastFinalizationRenderProgress = INITIAL_FINALIZATION_PROGRESS_STATE.lastRenderProgress;
	private lastFinalizationAudioProgress = INITIAL_FINALIZATION_PROGRESS_STATE.lastAudioProgress;

	constructor(
		private readonly onProgress: ((progress: ExportProgress) => void) | undefined,
		private readonly metrics: ExportMetricsRecorder,
		private readonly queueStats: () => EncodeQueueStats,
		private readonly now: () => number = nowMs,
	) {}

	/** Starts the frame loop's clock. */
	start(): void {
		this.exportStartTimeMs = this.now();
		this.lastThroughputLogTimeMs = this.exportStartTimeMs;
		this.lastProgressSampleTimeMs = this.exportStartTimeMs;
		this.lastProgressSampleFrame = 0;
		this.displayedRenderFps = 0;
	}

	reset(): void {
		this.exportStartTimeMs = 0;
		this.lastThroughputLogTimeMs = 0;
		this.activeFinalizationProgressWatchdog = null;
		this.lastFinalizationRenderProgress =
			INITIAL_FINALIZATION_PROGRESS_STATE.lastRenderProgress;
		this.lastFinalizationAudioProgress = INITIAL_FINALIZATION_PROGRESS_STATE.lastAudioProgress;
		this.lastProgressSampleTimeMs = 0;
		this.lastProgressEmitTimeMs = Number.NEGATIVE_INFINITY;
		this.lastProgressSampleFrame = 0;
		this.displayedRenderFps = 0;
	}

	/** Progress while finalizing; finalize progress never goes backwards. */
	reportFinalizing(totalFrames: number, renderProgress: number, audioProgress?: number): void {
		const nextProgress = advanceFinalizationProgress({
			renderProgress,
			audioProgress,
			state: {
				lastRenderProgress: this.lastFinalizationRenderProgress,
				lastAudioProgress: this.lastFinalizationAudioProgress,
			},
		});
		if (nextProgress.progressed) {
			this.activeFinalizationProgressWatchdog?.refreshProgress();
		}
		this.lastFinalizationRenderProgress = nextProgress.lastRenderProgress;
		this.lastFinalizationAudioProgress = nextProgress.lastAudioProgress;
		this.report(
			totalFrames,
			totalFrames,
			"finalizing",
			nextProgress.lastRenderProgress,
			typeof audioProgress === "number" && Number.isFinite(audioProgress)
				? nextProgress.lastAudioProgress
				: undefined,
		);
	}

	report(
		currentFrame: number,
		totalFrames: number,
		phase: ExportProgress["phase"] = "extracting",
		renderProgress?: number,
		audioProgress?: number,
	): void {
		const nowMs = this.now();
		const elapsedSeconds = Math.max((nowMs - this.exportStartTimeMs) / 1000, 0.001);
		const averageRenderFps = currentFrame / elapsedSeconds;
		const sampleElapsedMs = Math.max(nowMs - this.lastProgressSampleTimeMs, 1);
		const sampleFrameDelta = Math.max(currentFrame - this.lastProgressSampleFrame, 0);
		const sampleRenderFps = (sampleFrameDelta * 1000) / sampleElapsedMs;
		this.updateDisplayedRenderFps(
			sampleElapsedMs,
			currentFrame,
			totalFrames,
			sampleRenderFps,
			averageRenderFps,
		);
		const displayedRenderFps =
			this.displayedRenderFps > 0 ? this.displayedRenderFps : sampleRenderFps;

		if (nowMs - this.lastThroughputLogTimeMs >= 1000 || currentFrame === totalFrames) {
			this.logThroughput(nowMs, phase, currentFrame, totalFrames, elapsedSeconds, {
				averageRenderFps,
				sampleRenderFps,
				displayedRenderFps,
			});
		}

		// Per-frame progress drives React state in the editor. Rendering the export
		// dialog hundreds of times per second costs more renderer CPU than the
		// export loop itself, so mid-render updates are rate limited.
		const shouldEmitProgress =
			phase !== "extracting" ||
			currentFrame <= 1 ||
			currentFrame >= totalFrames ||
			nowMs - this.lastProgressEmitTimeMs >= PROGRESS_EMIT_INTERVAL_MS;
		if (this.onProgress && shouldEmitProgress) {
			this.lastProgressEmitTimeMs = nowMs;
			this.emit(this.onProgress, currentFrame, totalFrames, phase, averageRenderFps, {
				renderFps: displayedRenderFps,
				renderProgress,
				audioProgress,
			});
		}
	}

	/** Awaits a finalization stage under the finalization timeout for this export's length. */
	awaitStage<T>(
		promise: Promise<T>,
		stage: string,
		workload: FinalizationTimeoutWorkload = "default",
		progressAware = false,
	): Promise<T> {
		return withFinalizationTimeout({
			promise,
			stage,
			effectiveDurationSec: this.metrics.effectiveDurationSec,
			workload,
			progressAware,
			onWatchdogChanged: (watchdog) => {
				this.activeFinalizationProgressWatchdog = watchdog;
			},
		});
	}

	/** Smooths the shown FPS over samples of at least 500 ms (and the last frame). */
	private updateDisplayedRenderFps(
		sampleElapsedMs: number,
		currentFrame: number,
		totalFrames: number,
		sampleRenderFps: number,
		averageRenderFps: number,
	): void {
		if (sampleElapsedMs >= 500 || currentFrame === totalFrames) {
			this.displayedRenderFps =
				this.displayedRenderFps > 0
					? this.displayedRenderFps * 0.35 + sampleRenderFps * 0.65
					: sampleRenderFps;
		} else if (this.displayedRenderFps <= 0) {
			this.displayedRenderFps = averageRenderFps;
		}
	}

	private emit(
		onProgress: (progress: ExportProgress) => void,
		currentFrame: number,
		totalFrames: number,
		phase: ExportProgress["phase"],
		averageRenderFps: number,
		values: { renderFps: number; renderProgress?: number; audioProgress?: number },
	): void {
		const remainingFrames = Math.max(totalFrames - currentFrame, 0);
		const safeRenderProgress =
			phase === "finalizing"
				? Math.max(0, Math.min(values.renderProgress ?? 100, 100))
				: undefined;
		const { metrics } = this;
		onProgress({
			currentFrame,
			totalFrames,
			percentage: getProgressPercentage(phase, safeRenderProgress, currentFrame, totalFrames),
			estimatedTimeRemaining: averageRenderFps > 0 ? remainingFrames / averageRenderFps : 0,
			renderFps: values.renderFps,
			renderBackend: metrics.renderBackend ?? undefined,
			encodeBackend: metrics.encodeBackend ?? undefined,
			encoderName: metrics.encoderName ?? undefined,
			phase,
			renderProgress: safeRenderProgress,
			audioProgress: values.audioProgress,
		});
	}

	private logThroughput(
		nowMs: number,
		phase: ExportProgress["phase"],
		currentFrame: number,
		totalFrames: number,
		elapsedSeconds: number,
		rates: { averageRenderFps: number; sampleRenderFps: number; displayedRenderFps: number },
	): void {
		const { metrics } = this;
		const queues = this.queueStats();
		const safeFrameCount = Math.max(metrics.processedFrameCount, 1);
		metrics.peakEncodeQueueSize = Math.max(metrics.peakEncodeQueueSize, queues.encodeBacklog);
		console.log(
			`[VideoExporter] Progress ${JSON.stringify({
				phase,
				currentFrame,
				totalFrames,
				elapsedSec: Number(elapsedSeconds.toFixed(2)),
				averageRenderFps: Number(rates.averageRenderFps.toFixed(1)),
				sampleRenderFps: Number(rates.sampleRenderFps.toFixed(1)),
				displayedRenderFps: Number(rates.displayedRenderFps.toFixed(1)),
				renderBackend: metrics.renderBackend ?? undefined,
				encodeBackend: metrics.encodeBackend ?? undefined,
				encoderName: metrics.encoderName ?? undefined,
				encoderQueueSize: queues.encoderQueueSize,
				pendingEncodeQueue: queues.pendingEncodeQueue,
				encodeBacklog: queues.encodeBacklog,
				peakEncodeQueueSize: metrics.peakEncodeQueueSize,
				nativeWriteInFlight: queues.nativeWriteInFlight,
				peakNativeWriteInFlight: metrics.peakNativeWriteInFlight,
				averageFrameCallbackMs: Number(
					(metrics.frameCallbackTimeMs / safeFrameCount).toFixed(3),
				),
				averageRenderFrameMs: Number(
					(metrics.renderFrameTimeMs / safeFrameCount).toFixed(3),
				),
				averageEncodeWaitMs: Number((metrics.encodeWaitTimeMs / safeFrameCount).toFixed(3)),
				averageNativeCaptureMs: averageIfMeasured(
					metrics.nativeCaptureTimeMs,
					safeFrameCount,
				),
				averageNativeWriteMs: averageIfMeasured(metrics.nativeWriteTimeMs, safeFrameCount),
			})}`,
		);
		this.lastThroughputLogTimeMs = nowMs;
		this.lastProgressSampleTimeMs = nowMs;
		this.lastProgressSampleFrame = currentFrame;
	}
}
