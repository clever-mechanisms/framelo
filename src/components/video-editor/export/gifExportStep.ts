import type { ExportProgress, ExportResult } from "@/lib/exporter";
import type { GifFrameRate } from "@/lib/exporter/gifExport";
import { streamExportBlobToTempFile } from "./exportPersistence";
import type { CancelableExporter } from "./useExportSession";

type GifConversionApi = Pick<
	Window["electronAPI"],
	| "convertExportToGif"
	| "cancelExportGifConversion"
	| "onExportGifProgress"
	| "discardExportedTemp"
>;

/** Progress shown while FFmpeg turns the rendered MP4 into a GIF (0-1). */
export function resolveGifConversionProgress(
	previous: ExportProgress | null,
	progress: number,
): ExportProgress {
	const percentage = Math.round(Math.max(0, Math.min(1, progress)) * 1000) / 10;
	return {
		currentFrame: previous?.totalFrames ?? previous?.currentFrame ?? 1,
		totalFrames: previous?.totalFrames ?? previous?.currentFrame ?? 1,
		percentage,
		estimatedTimeRemaining: 0,
		renderBackend: previous?.renderBackend,
		encodeBackend: previous?.encodeBackend,
		encoderName: previous?.encoderName,
		phase: "gif",
		renderProgress: percentage,
	};
}

/** A unique id for one conversion; `randomUUID` needs a secure context, `getRandomValues` does not. */
function createJobId() {
	if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
	const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	return `gif-${Date.now()}-${suffix}`;
}

/**
 * Second step of a GIF export: hands the rendered MP4 to the main process, which converts
 * it with FFmpeg and returns a GIF temp in its place. While it runs, `setCanceler` holds a
 * handle that stops FFmpeg, so the export sheet's Cancel keeps working.
 */
export async function convertRenderedExportToGif({
	result,
	frameRate,
	onProgress,
	setCanceler,
	isCancelled = () => false,
	api = window.electronAPI,
	streamBlobToTempFile = streamExportBlobToTempFile,
}: {
	result: ExportResult;
	frameRate: GifFrameRate;
	onProgress: (progress: number) => void;
	setCanceler: (canceler: CancelableExporter) => void;
	/**
	 * True once the export sheet's Cancel has fired. Checked right before FFmpeg starts:
	 * a Cancel that lands while a blob render is still being written to disk would
	 * otherwise reach the finished exporter (a no-op) and the conversion would run anyway.
	 */
	isCancelled?: () => boolean;
	api?: GifConversionApi;
	streamBlobToTempFile?: (blob: Blob, extension: string) => Promise<string | null>;
}): Promise<ExportResult> {
	if (!result.success) return result;
	const mp4TempPath =
		result.tempFilePath ??
		(result.blob ? await streamBlobToTempFile(result.blob, "mp4") : null);
	if (!mp4TempPath) {
		return {
			success: false,
			error: "Export produced no video to convert",
			metrics: result.metrics,
		};
	}

	if (isCancelled()) {
		await api.discardExportedTemp(mp4TempPath).catch(() => undefined);
		return { success: false, error: "GIF conversion canceled", metrics: result.metrics };
	}

	const jobId = createJobId();
	setCanceler({ cancel: () => void api.cancelExportGifConversion(jobId) });
	const unsubscribe = api.onExportGifProgress((payload) => {
		if (payload.jobId === jobId) onProgress(payload.progress);
	});
	try {
		onProgress(0);
		const conversion = await api.convertExportToGif({
			jobId,
			tempPath: mp4TempPath,
			frameRate,
		});
		return conversion.success
			? { success: true, tempFilePath: conversion.tempPath, metrics: result.metrics }
			: { success: false, error: conversion.error, metrics: result.metrics };
	} finally {
		unsubscribe();
	}
}
