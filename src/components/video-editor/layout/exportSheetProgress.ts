import type { Translator } from "@/contexts/I18nContext";
import type { ExportProgress } from "@/lib/exporter";
import type { useExportStatusViewModel } from "../export/useExportStatusViewModel";

type Translate = Translator;

/** How the export sheet and its header trigger show a running export's progress. */
export type ExportProgressDisplay = {
	isProgressIndeterminate: boolean;
	progressValue: number;
	/** Closing the sheet keeps the export running, so the trigger shows its percentage. */
	showTriggerPercent: boolean;
	exportingLabel: string;
	triggerExportingText: string;
	progressCaption: string | null;
	rendererCaption: string | null;
};

function exportProgressValue(
	exportProgress: ExportProgress | null,
	isRenderingAudio: boolean,
	exportFinalizingProgress: number | null,
): number {
	const value = isRenderingAudio
		? (exportProgress?.audioProgress ?? 0) * 100
		: (exportFinalizingProgress ?? exportProgress?.percentage ?? 8);
	return Math.min(value, 100);
}

export function resolveExportProgressDisplay(
	t: Translate,
	exportProgress: ExportProgress | null,
	exportStatus: ReturnType<typeof useExportStatusViewModel>,
): ExportProgressDisplay {
	const {
		isExportPreparing,
		isExportSaving,
		isRenderingAudio,
		isExportFinalSaveIndeterminate,
		exportFinalizingProgress,
		exportRenderSpeedLabel,
		runtimeLabel,
	} = exportStatus;
	const isProgressIndeterminate =
		isExportPreparing || isExportSaving || isExportFinalSaveIndeterminate;
	const progressValue = exportProgressValue(
		exportProgress,
		isRenderingAudio,
		exportFinalizingProgress,
	);
	const showTriggerPercent = Boolean(exportProgress) && !isProgressIndeterminate;
	const exportingLabel = t("editor.exportStatus.exporting", "Exporting");
	const triggerExportingText = showTriggerPercent
		? t("editor.exportStatus.exportingPercent", "Exporting {{percent}}%", {
				percent: Math.round(progressValue),
			})
		: exportingLabel;
	const rendererCaption = runtimeLabel
		? t("editor.exportStatus.renderer", "Renderer: {{path}}", { path: runtimeLabel })
		: null;
	const progressCaption = isRenderingAudio
		? t("editor.export.processingAudioEdits", "Processing audio with speed/overlay edits")
		: exportRenderSpeedLabel;
	return {
		isProgressIndeterminate,
		progressValue,
		showTriggerPercent,
		exportingLabel,
		triggerExportingText,
		progressCaption,
		rendererCaption,
	};
}
