import type { ExportBackpressureProfile } from "../exportTuning";
import type {
	ExportEncodeBackend,
	ExportFinalizationStageMetrics,
	ExportMetrics,
	ExportRenderBackend,
} from "../types";

export function nowMs(): number {
	if (typeof performance !== "undefined" && typeof performance.now === "function") {
		return performance.now();
	}

	return Date.now();
}

/** `totalMs` per processed frame, or undefined before the first frame. */
function perFrame(totalMs: number, frameCount: number): number | undefined {
	return frameCount > 0 ? totalMs / Math.max(frameCount, 1) : undefined;
}

/**
 * What one export attempt measured and which pipeline it ran on: stage timings, frame-loop
 * totals, queue peaks, and the render/encode backends. Feeds the final metrics, the progress
 * log and export error reports.
 */
export class ExportMetricsRecorder {
	totalExportStartTimeMs = 0;
	metadataLoadTimeMs = 0;
	rendererInitTimeMs = 0;
	nativeSessionStartTimeMs = 0;
	/** Measured once per export (not per attempt), so `reset` keeps it. */
	runtimeDiagnosticsTimeMs = 0;
	decodeLoopTimeMs = 0;
	frameCallbackTimeMs = 0;
	renderFrameTimeMs = 0;
	encodeWaitTimeMs = 0;
	encodeWaitEvents = 0;
	peakEncodeQueueSize = 0;
	peakNativeWriteInFlight = 0;
	nativeCaptureTimeMs = 0;
	nativeWriteTimeMs = 0;
	finalizationTimeMs = 0;
	finalizationStageMs: ExportFinalizationStageMetrics = {};
	processedFrameCount = 0;
	effectiveDurationSec = 0;
	renderBackend: ExportRenderBackend | null = null;
	encodeBackend: ExportEncodeBackend | null = null;
	encoderName: string | null = null;
	backpressureProfile: ExportBackpressureProfile | null = null;

	/** Clears everything an attempt measured. */
	reset(): void {
		this.totalExportStartTimeMs = 0;
		this.metadataLoadTimeMs = 0;
		this.rendererInitTimeMs = 0;
		this.nativeSessionStartTimeMs = 0;
		this.decodeLoopTimeMs = 0;
		this.frameCallbackTimeMs = 0;
		this.renderFrameTimeMs = 0;
		this.encodeWaitTimeMs = 0;
		this.encodeWaitEvents = 0;
		this.peakEncodeQueueSize = 0;
		this.peakNativeWriteInFlight = 0;
		this.nativeCaptureTimeMs = 0;
		this.nativeWriteTimeMs = 0;
		this.finalizationTimeMs = 0;
		this.finalizationStageMs = {};
		this.effectiveDurationSec = 0;
		this.processedFrameCount = 0;
		this.renderBackend = null;
		this.encodeBackend = null;
		this.encoderName = null;
		this.backpressureProfile = null;
	}

	/** Records how long `task` took as finalization stage `stage`. */
	async measureFinalizationStage<T>(
		stage: keyof ExportFinalizationStageMetrics,
		task: () => Promise<T>,
	): Promise<T> {
		const startedAt = nowMs();
		try {
			return await task();
		} finally {
			this.finalizationStageMs[stage] = nowMs() - startedAt;
		}
	}

	build(): ExportMetrics {
		const totalElapsedMs =
			this.totalExportStartTimeMs > 0 ? nowMs() - this.totalExportStartTimeMs : 0;
		const frameCount = this.processedFrameCount;
		const hasFinalizationStageMetrics = Object.keys(this.finalizationStageMs).length > 0;

		return {
			totalElapsedMs,
			runtimeDiagnosticsMs: this.runtimeDiagnosticsTimeMs,
			metadataLoadMs: this.metadataLoadTimeMs,
			rendererInitMs: this.rendererInitTimeMs,
			nativeSessionStartMs: this.nativeSessionStartTimeMs,
			decodeLoopMs: this.decodeLoopTimeMs,
			frameCallbackMs: this.frameCallbackTimeMs,
			renderFrameMs: this.renderFrameTimeMs,
			encodeWaitMs: this.encodeWaitTimeMs,
			encodeWaitEvents: this.encodeWaitEvents,
			peakEncodeQueueSize: this.peakEncodeQueueSize,
			peakNativeWriteInFlight: this.peakNativeWriteInFlight,
			nativeCaptureMs: this.nativeCaptureTimeMs,
			nativeWriteMs: this.nativeWriteTimeMs,
			finalizationMs: this.finalizationTimeMs,
			frameCount,
			renderBackend: this.renderBackend ?? undefined,
			encodeBackend: this.encodeBackend ?? undefined,
			encoderName: this.encoderName ?? undefined,
			backpressureProfile: this.backpressureProfile?.name,
			effectiveDurationSec: this.effectiveDurationSec || undefined,
			finalizationStageMs: hasFinalizationStageMetrics ? this.finalizationStageMs : undefined,
			averageFrameCallbackMs: perFrame(this.frameCallbackTimeMs, frameCount),
			averageRenderFrameMs: perFrame(this.renderFrameTimeMs, frameCount),
			averageEncodeWaitMs: perFrame(this.encodeWaitTimeMs, frameCount),
			averageNativeCaptureMs: perFrame(this.nativeCaptureTimeMs, frameCount),
			averageNativeWriteMs: perFrame(this.nativeWriteTimeMs, frameCount),
		};
	}
}
