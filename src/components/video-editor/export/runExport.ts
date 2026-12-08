import { getGifExportFileName } from "@/lib/exporter/gifExport";
import { getLocalFilePath } from "@/lib/exporter/localMediaSource";
import { type ExportRun, type ExportRunOutcome, gifOptionsOf } from "./exportRun";
import { resolveMp4Encoding } from "./mp4EncodingStep";
import { type PreviewSize, renderExport } from "./renderExportStep";
import { handleRenderFailed, handleSaveOutcome, saveRenderedExport } from "./saveExportStep";

/**
 * Settles once a just-stopped recording has finished mixing its system and microphone audio;
 * null when there is nothing to wait for.
 */
function recordingAudioMixDone(videoPath: string): Promise<unknown> | null {
	const localSourcePath = getLocalFilePath(videoPath);
	if (!localSourcePath || !window.electronAPI?.waitForRecordingAudioMix) return null;
	return window.electronAPI.waitForRecordingAudioMix(localSourcePath).catch(() => undefined);
}

/** Renders, saves and reports one export; null when it was cancelled along the way. */
export async function runExport(run: ExportRun): Promise<ExportRunOutcome | null> {
	const { input, settings } = run;
	// A recording stopped moments ago may still be mixing its audio: export reads it once done.
	const audioMixDone = recordingAudioMixDone(run.videoPath);
	if (audioMixDone) {
		await audioMixDone;
		if (run.isCancelled()) return null;
	}

	// Get preview CONTAINER dimensions for scaling
	const containerElement = input.videoPlaybackRef.current?.containerRef?.current;
	const preview: PreviewSize = {
		width: containerElement?.clientWidth || 1920,
		height: containerElement?.clientHeight || 1080,
	};
	const encoding = await resolveMp4Encoding(run);
	if (!encoding) return null;
	const result = await renderExport(run, encoding, preview);
	if (!result) return null;
	run.listener.rendered({
		backendPreference: encoding.backendPreference,
		encodingMode: encoding.encodingMode,
		shadowIntensity: encoding.shadowIntensity,
		metrics: result.metrics,
	});

	if (!result.success || !(result.blob || result.tempFilePath)) {
		return handleRenderFailed(run, result);
	}

	const timestamp = Date.now();
	const fileName = gifOptionsOf(settings)
		? getGifExportFileName(timestamp)
		: `export-${timestamp}.mp4`;
	input.exportSession.markExportAsSaving();
	const saved = await saveRenderedExport(run, result, fileName);
	if (!saved) return null;
	return handleSaveOutcome(run, saved);
}
