import type { ExportFormat, ExportProgress } from "@/lib/exporter";

export type ExportStatusModel = {
	isExportSaving: boolean;
	isExportPreparing: boolean;
	isExportFinalizing: boolean;
	/** FFmpeg is turning the rendered MP4 into the GIF. */
	isConvertingGif: boolean;
	isRenderingAudio: boolean;
	exportFinalizingProgress: number | null;
	exportFinalizingPercent: number | null;
	isExportMuxingAndSaving: boolean;
	isExportFinalSaveIndeterminate: boolean;
	isExportInProgress: boolean;
	shouldSuspendPreviewRendering: boolean;
	renderSpeedFps: string | null;
	runtimeLabel: string | null;
};

export function resolveExportStatusModel({
	isExporting,
	exportProgress,
	exportFormat,
}: {
	isExporting: boolean;
	exportProgress: ExportProgress | null;
	exportFormat: ExportFormat;
}): ExportStatusModel {
	const phase = exportProgress?.phase;
	const isExportSaving = phase === "saving";
	const isExportPreparing = isExporting && (!exportProgress || phase === "preparing");
	const isExportFinalizing = phase === "finalizing";
	const isConvertingGif = phase === "gif";
	const isRenderingAudio =
		isExportFinalizing && typeof exportProgress?.audioProgress === "number";
	const exportFinalizingProgress = isExportFinalizing
		? resolveFinalizingProgress(exportProgress)
		: null;
	const exportFinalizingPercent =
		exportFinalizingProgress === null ? null : Math.round(exportFinalizingProgress);
	const isExportMuxingAndSaving =
		isExportFinalizing && exportFormat === "mp4" && !isRenderingAudio;
	const isExportFinalSaveIndeterminate =
		isExportMuxingAndSaving && (exportFinalizingPercent ?? 0) >= 98;
	const isRenderingFrames =
		!isExportPreparing && !isExportFinalizing && !isConvertingGif && !isExportSaving;

	return {
		isExportSaving,
		isExportPreparing,
		isExportFinalizing,
		isConvertingGif,
		isRenderingAudio,
		exportFinalizingProgress,
		exportFinalizingPercent,
		isExportMuxingAndSaving,
		isExportFinalSaveIndeterminate,
		// GIFs render through the same MP4 pipeline before they are converted.
		isExportInProgress: isExporting || exportProgress !== null,
		shouldSuspendPreviewRendering: isExporting,
		renderSpeedFps: isRenderingFrames ? formatRenderSpeedFps(exportProgress) : null,
		runtimeLabel: resolveRuntimeLabel(exportProgress),
	};
}

/** Render progress while finalizing, falling back to the overall percentage, as 0–100. */
function resolveFinalizingProgress(exportProgress: ExportProgress | null): number {
	const raw =
		typeof exportProgress?.renderProgress === "number"
			? exportProgress.renderProgress
			: (exportProgress?.percentage ?? 100);
	return clampFinalizingProgress(raw);
}

/** Frames per second with one decimal, or null when the exporter reports no usable rate. */
function formatRenderSpeedFps(exportProgress: ExportProgress | null): string | null {
	const renderFps = exportProgress?.renderFps;
	if (typeof renderFps !== "number" || !Number.isFinite(renderFps) || renderFps <= 0) {
		return null;
	}
	return renderFps.toFixed(1);
}

/** Finalizing progress as 0–100; a non-finite value reads as 0. */
function clampFinalizingProgress(value: number): number {
	const finite = Number.isFinite(value) ? value : 0;
	return Math.max(0, Math.min(100, finite));
}

function rendererLabelOf(renderBackend: ExportProgress["renderBackend"]): string | null {
	if (renderBackend === "webgpu") return "WebGPU";
	if (renderBackend === "webgl") return "WebGL";
	return null;
}

function encoderLabelOf(encodeBackend: ExportProgress["encodeBackend"]): string | null {
	if (encodeBackend === "ffmpeg") return "native encoder";
	if (encodeBackend === "webcodecs") return "WebCodecs";
	return null;
}

function resolveRuntimeLabel(exportProgress: ExportProgress | null): string | null {
	const renderBackend = exportProgress?.renderBackend;
	const encodeBackend = exportProgress?.encodeBackend;
	const encoderName = exportProgress?.encoderName;

	if (!renderBackend && !encodeBackend && !encoderName) {
		return null;
	}

	const rendererLabel = rendererLabelOf(renderBackend);
	const encoderLabel = encoderLabelOf(encodeBackend);
	const pathLabel =
		rendererLabel && encoderLabel
			? `${rendererLabel} + ${encoderLabel}`
			: (rendererLabel ?? encoderLabel);

	if (!pathLabel) {
		return encoderName ?? null;
	}

	return encoderName ? `${pathLabel} (${encoderName})` : pathLabel;
}
