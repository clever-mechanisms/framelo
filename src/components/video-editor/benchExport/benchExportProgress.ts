import type { ExportProgress } from "@/lib/exporter/types";

const DEFAULT_SAMPLE_INTERVAL_MS = 1000;

type BenchExportProgressSample = {
	elapsedMs: number;
	phase: NonNullable<ExportProgress["phase"]> | "extracting";
	currentFrame: number;
	totalFrames: number;
	percentage: number;
	estimatedTimeRemaining: number;
	renderFps?: number;
	renderBackend?: ExportProgress["renderBackend"];
	encodeBackend?: ExportProgress["encodeBackend"];
	encoderName?: string;
};

type BenchExportProgressSamplerOptions = {
	startedAtMs: number;
	now?: () => number;
	sampleIntervalMs?: number;
};

/**
 * The report's progress timeline: the first update, every phase change, one update per
 * interval and the last frame.
 */
export function createBenchExportProgressSampler({
	startedAtMs,
	now = () => performance.now(),
	sampleIntervalMs = DEFAULT_SAMPLE_INTERVAL_MS,
}: BenchExportProgressSamplerOptions) {
	const samples: BenchExportProgressSample[] = [];
	let lastSampleAt = 0;
	let lastSamplePhase: ExportProgress["phase"] | "extracting" | undefined;

	const record = (progress: ExportProgress) => {
		const timestamp = now();
		const phase = progress.phase ?? "extracting";
		const shouldSample =
			samples.length === 0 ||
			phase !== lastSamplePhase ||
			timestamp - lastSampleAt >= sampleIntervalMs ||
			progress.currentFrame >= progress.totalFrames;

		if (!shouldSample) {
			return;
		}

		samples.push({
			elapsedMs: Math.round(timestamp - startedAtMs),
			phase,
			currentFrame: progress.currentFrame,
			totalFrames: progress.totalFrames,
			percentage: progress.percentage,
			estimatedTimeRemaining: progress.estimatedTimeRemaining,
			renderFps: progress.renderFps,
			renderBackend: progress.renderBackend,
			encodeBackend: progress.encodeBackend,
			encoderName: progress.encoderName,
		});
		lastSampleAt = timestamp;
		lastSamplePhase = phase;
	};

	return {
		record,
		samples,
	};
}
