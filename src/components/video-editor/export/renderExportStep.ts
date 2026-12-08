import { DEFAULT_MP4_CODEC } from "@/lib/exporter/mp4Support";
import type { ExportResult } from "@/lib/exporter/types";
import { resolveWebcamVideoUrl } from "@/lib/project/projectPersistence";
import { findClipAtTimelineTime } from "@/lib/scene/model/clips";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";
import { buildExportRenderOptions } from "./buildExportRenderOptions";
import { discardCancelledTemp, type ExportRun, gifOptionsOf } from "./exportRun";
import type { ExportRunnerInput } from "./exportRunnerSupport";
import { convertRenderedExportToGif, resolveGifConversionProgress } from "./gifExportStep";
import type { Mp4Encoding } from "./mp4EncodingStep";

/** The preview container's size, which the export scales overlays against. */
export interface PreviewSize {
	width: number;
	height: number;
}

/** The clip whose recorded-audio mix the export uses: the selected one, else the one at the playhead. */
function sourceAudioTrackSettingsForExport({ audio, timeline }: ExportRunnerInput) {
	if (timeline.selectedClipId === null) {
		const clipAtPlayhead = findClipAtTimelineTime(
			editorPlayheadStore.getTime() * 1000,
			timeline.edit.clipRegions,
		);
		return audio.getSourceAudioTrackSettingsForClip(clipAtPlayhead?.id ?? null);
	}
	return audio.selectedClipSourceAudioTrackSettings;
}

/** Renders the MP4 (and converts it to GIF); null when the run was cancelled meanwhile. */
export async function renderExport(
	run: ExportRun,
	encoding: Mp4Encoding,
	preview: PreviewSize,
): Promise<ExportResult | null> {
	const { input, settings } = run;
	const { appearance, audio, exportOverrides, exportSession } = input;
	const { exporterRef, setExportProgress } = exportSession;
	const sourceAudioTrackSettings = sourceAudioTrackSettingsForExport(input);
	// The webcam the preview shows (resolved now if the preview's URL is still pending).
	const webcamVideoUrl = await resolveWebcamVideoUrl(
		appearance.settings.webcam.sourcePath,
		appearance.resolvedWebcamVideoUrl,
	);

	const exporterConfig = {
		videoUrl: run.videoPath,
		width: encoding.width,
		height: encoding.height,
		frameRate: encoding.frameRate,
		bitrate: encoding.bitrate,
		codec: DEFAULT_MP4_CODEC,
		videoCodec: encoding.videoCodec,
		encodingMode: encoding.encodingMode,
		preferredEncoderPath: encoding.encoderPath,
		preferredRenderBackend: exportOverrides.renderBackend,
		maxEncodeQueue: exportOverrides.maxEncodeQueue,
		maxDecodeQueue: exportOverrides.maxDecodeQueue,
		maxPendingFrames: exportOverrides.maxPendingFrames,
		...buildExportRenderOptions({
			settings: appearance.settings,
			webcamVideoUrl,
			timeline: input.renderTimeline,
			effectiveShowCursor: input.effectiveShowCursor,
			previewWidth: preview.width,
			previewHeight: preview.height,
			effectiveShadowIntensity: encoding.shadowIntensity,
			onProgress: (progress) => {
				if (run.isCancelled()) return;
				run.listener.progress(progress);
				setExportProgress(progress);
			},
		}),
		sourceAudioFallbackPaths: audio.sourceAudioFallbackPaths,
		sourceAudioFallbackStartDelayMsByPath: audio.sourceAudioFallbackStartDelayMsByPath,
		sourceAudioTrackSettings,
		videoOnly: settings.format === "gif",
	};

	const { VideoExporter } = await import("@/lib/exporter/videoExporter");
	if (run.isCancelled()) return null;
	const exporter = new VideoExporter({
		...exporterConfig,
		backendPreference: encoding.backendPreference,
	});

	exporterRef.current = exporter;
	const renderResult = await exporter.export();
	if (run.isCancelled()) return null;
	const gifOptions = gifOptionsOf(settings);
	if (!gifOptions) return renderResult;

	const result = await convertRenderedExportToGif({
		result: renderResult,
		frameRate: gifOptions.frameRate,
		isCancelled: run.isCancelled,
		setCanceler: (canceler) => {
			exporterRef.current = canceler;
		},
		onProgress: (progress) => {
			if (run.isCancelled()) return;
			setExportProgress((previous) => resolveGifConversionProgress(previous, progress));
		},
	});
	if (run.isCancelled()) {
		// Cancel can land just as FFmpeg finishes; drop the GIF it produced.
		if (result.tempFilePath) {
			await discardCancelledTemp({ fileName: "", tempFilePath: result.tempFilePath });
		}
		return null;
	}
	return result;
}
