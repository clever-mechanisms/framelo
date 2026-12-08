import { useEffect, useRef } from "react";
import type { ExportSettings } from "@/lib/exporter";
import type { ExportRunListener } from "../export/exportRun";
import { resolveExportStartSettings } from "../export/exportStartSettings";
import type { BenchExportLaunch } from "./benchExportLaunch";
import { createBenchExportReporter, writeBenchExportReport } from "./benchExportReport";

const BENCH_EXPORT_READY_TIMEOUT_MS = 30_000;

type UseBenchExportAutomationInput = {
	/** The bench launch, or null (then this hook does nothing). */
	launch: BenchExportLaunch | null;
	cursorTelemetrySourcePath: string | null;
	duration: number;
	error: string | null;
	isPreviewReady: boolean;
	loading: boolean;
	/** Whether the recording's audio was found (MP4 exports wait for it). */
	sourceAudioStatus: "loading" | "ready" | "error";
	videoPath: string | null;
	videoSourcePath: string | null;
	handleExport: (settings: ExportSettings, listener: ExportRunListener) => Promise<void>;
};

/** The export a bench launch starts: a GIF when it asks for one, else an MP4. */
function benchStartSettings(launch: BenchExportLaunch): ExportSettings {
	if (launch.gifFrameRate) {
		return resolveExportStartSettings({
			exportFormat: "gif",
			includeCaptionSidecar: false,
			exportEncodingMode: "quality",
			exportQuality: "medium",
			mp4FrameRate: 30,
			exportVideoCodec: "h264",
			gifFrameRate: launch.gifFrameRate,
		});
	}
	return {
		format: "mp4",
		quality: "good",
		encodingMode: launch.exportOverrides.encodingMode ?? "balanced",
	};
}

/** The editor's load error, counting a recording whose audio could not be found. */
function loadError(
	error: string | null,
	sourceAudioStatus: UseBenchExportAutomationInput["sourceAudioStatus"],
): string | null {
	return error ?? (sourceAudioStatus === "error" ? "Could not load recording audio." : null);
}

/**
 * Drives a bench launch: once the source is loaded and the preview is ready, exports it with a
 * reporter; a load error or a 30 s wait writes a failure report and closes the window instead.
 */
export function useBenchExportAutomation(input: UseBenchExportAutomationInput) {
	const { launch, cursorTelemetrySourcePath, duration, isPreviewReady, handleExport } = input;
	const { videoPath, videoSourcePath } = input;
	const error = loadError(input.error, input.sourceAudioStatus);
	const loading = input.loading || input.sourceAudioStatus === "loading";
	const projectPath = launch && "projectPath" in launch.source ? launch.source.projectPath : null;
	const outputPath = launch?.exportOverrides.outputPath ?? null;
	const startedRef = useRef(false);
	const readyStateRef = useRef<Record<string, unknown>>({});

	useEffect(() => {
		readyStateRef.current = {
			cursorTelemetrySourcePath,
			duration,
			hasVideoPath: Boolean(videoPath),
			isPreviewReady,
			loading,
			projectPath,
			videoSourcePath,
		};
	}, [
		cursorTelemetrySourcePath,
		duration,
		isPreviewReady,
		loading,
		projectPath,
		videoPath,
		videoSourcePath,
	]);

	useEffect(() => {
		if (!launch) return;
		const timeoutId = window.setTimeout(() => {
			if (startedRef.current) return;
			startedRef.current = true;
			void writeBenchExportReport(outputPath, {
				success: false,
				phase: "ready",
				error: `Bench export did not become ready within ${BENCH_EXPORT_READY_TIMEOUT_MS}ms.`,
				readyState: readyStateRef.current,
			}).finally(() => window.close());
		}, BENCH_EXPORT_READY_TIMEOUT_MS);
		return () => window.clearTimeout(timeoutId);
	}, [launch, outputPath]);

	useEffect(() => {
		if (!launch || startedRef.current) return;
		if (error) {
			startedRef.current = true;
			console.error(`[bench-export] ${error}`);
			void writeBenchExportReport(outputPath, {
				success: false,
				phase: "load",
				error,
				readyState: readyStateRef.current,
			}).finally(() => window.close());
			return;
		}
		if (!videoPath || loading || !isPreviewReady || duration <= 0) return;
		// A project's cursor telemetry must belong to its recording before the export reads it.
		if (projectPath && videoSourcePath && cursorTelemetrySourcePath !== videoSourcePath) {
			return;
		}

		startedRef.current = true;
		void handleExport(benchStartSettings(launch), createBenchExportReporter(outputPath));
	}, [
		cursorTelemetrySourcePath,
		error,
		handleExport,
		isPreviewReady,
		loading,
		duration,
		launch,
		outputPath,
		projectPath,
		videoPath,
		videoSourcePath,
	]);
}
