import { useMemo } from "react";
import type { Translator } from "@/contexts/I18nContext";
import type { ExportFormat, ExportProgress } from "@/lib/exporter";
import { type ExportStatusModel, resolveExportStatusModel } from "./exportStatusModel";
import type { ExportSession } from "./useExportSession";
import type { ExportSettingsState } from "./useExportSettings";

type Translate = Translator;

type Input = {
	t: Translate;
	session: ExportSession;
	settings: ExportSettingsState;
};

/** The finalizing step: MP4s mux audio and save (the last 2% has no progress), GIFs finalize. */
function resolveFinalizingLabel(
	t: Translate,
	status: ExportStatusModel,
	exportFormat: ExportFormat,
): string {
	const percent = status.exportFinalizingPercent ?? 100;
	if (exportFormat !== "mp4") {
		return t("editor.exportStatus.finalizingPercent", "Finalizing {{percent}}%", { percent });
	}
	if (status.isExportFinalSaveIndeterminate) {
		return t("editor.exportStatus.muxingAndSaving", "Muxing audio and saving file...");
	}
	return t("editor.exportStatus.muxingAndSavingPercent", "Muxing and saving {{percent}}%", {
		percent,
	});
}

/** The export sheet's progress line for the current phase. */
function resolveExportPercentLabel(
	t: Translate,
	status: ExportStatusModel,
	progress: ExportProgress | null,
	exportFormat: ExportFormat,
): string {
	if (!progress || status.isExportPreparing) {
		return t("editor.exportStatus.preparing", "Preparing export...");
	}
	if (status.isExportSaving) {
		return t("editor.exportStatus.saving", "Opening save dialog...");
	}
	if (status.isRenderingAudio) {
		return t("editor.exportStatus.renderingAudio", "Rendering audio {{percent}}%", {
			percent: Math.round((progress.audioProgress ?? 0) * 100),
		});
	}
	if (status.isExportFinalizing) {
		return resolveFinalizingLabel(t, status, exportFormat);
	}
	return t("editor.exportStatus.completePercent", "{{percent}}% complete", {
		percent: Math.round(progress.percentage),
	});
}

/** The export's status labels; a new object only when the export's state or format changes. */
export function useExportStatusViewModel({ t, session, settings }: Input) {
	const { isExporting, exportProgress } = session;
	const { exportFormat } = settings;
	return useMemo(
		() => resolveExportStatusViewModel(t, isExporting, exportProgress, exportFormat),
		[t, isExporting, exportProgress, exportFormat],
	);
}

function resolveExportStatusViewModel(
	t: Translate,
	isExporting: boolean,
	exportProgress: ExportProgress | null,
	exportFormat: ExportFormat,
) {
	const status = resolveExportStatusModel({ isExporting, exportProgress, exportFormat });
	const exportRenderSpeedLabel = status.renderSpeedFps
		? t("editor.exportStatus.renderSpeed", "Render speed {{fps}} FPS", {
				fps: status.renderSpeedFps,
			})
		: null;
	const progress = exportProgress;
	const exportPercentLabel = resolveExportPercentLabel(t, status, progress, exportFormat);

	// A GIF export ends with FFmpeg turning the rendered MP4 into the GIF.
	const gifConversionLabel =
		progress && status.isConvertingGif
			? t("editor.exportStatus.makingGif", "Making GIF {{percent}}%", {
					percent: Math.round(progress.percentage),
				})
			: null;

	return {
		...status,
		exportRenderSpeedLabel,
		exportPercentLabel: gifConversionLabel ?? exportPercentLabel,
	};
}
