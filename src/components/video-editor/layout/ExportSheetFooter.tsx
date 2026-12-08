import { Button } from "@/components/ui/button";
import { Copy, DownloadSimple, FolderSimple } from "@/components/ui/icons";
import { toast } from "@/components/ui/toast";
import type { Translator } from "@/contexts/I18nContext";
import { copyTextToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { CopyExportButton } from "../export/CopyExportButton";
import { resolveAvailableQuality } from "../export/exportDestinations";
import {
	estimateExportSizeBytes,
	formatExportDuration,
	formatExportSize,
} from "../export/exportEstimate";
import type { ExportDimensions } from "../export/useExportDimensions";
import type { ExportSettingsState } from "../export/useExportSettings";
import type { SheetState } from "./ExportSheetBody";

type Translate = Translator;

/**
 * The sheet footer's leading secondary action (Copy error, Show in Finder): a ghost button
 * pulled out by its padding so its icon lines up with the body text.
 */
const LEADING_FOOTER_ACTION_CLASS = "-ms-4 me-auto";

/** The footer's "MP4 video · 0:42 · Up to about 12 MB" line under the settings. */
export function exportSummary(
	t: Translate,
	locale: string,
	settings: ExportSettingsState,
	dimensions: ExportDimensions,
): string {
	const isGifExport = settings.exportFormat === "gif";
	const { outputDurationMs } = settings;
	const output = dimensions.mp4OutputDimensions[settings.exportQuality];
	const estimatedBytes = estimateExportSizeBytes({
		width: output.width,
		height: output.height,
		frameRate: settings.mp4FrameRate,
		quality: resolveAvailableQuality(dimensions.mp4OutputDimensions, settings.exportQuality),
		encodingMode: settings.exportEncodingMode,
		videoCodec: settings.exportVideoCodec,
		durationMs: outputDurationMs,
	});
	const parts = [
		isGifExport
			? t("settings.export.summaryFormatGif", "Looping GIF")
			: t("settings.export.summaryFormat", "MP4 video"),
	];
	if (outputDurationMs !== null) parts.push(formatExportDuration(outputDurationMs));
	// The MP4 bitrate model says nothing about a GIF's size.
	if (estimatedBytes !== null && !isGifExport) {
		parts.push(
			t("settings.export.estimate", "Up to about {{size}}", {
				size: formatExportSize(estimatedBytes, locale),
			}),
		);
	}
	return parts.filter(Boolean).join(" · ");
}

async function copyExportError(t: Translate, exportError: string | null): Promise<void> {
	if (!exportError) return;
	const copied = await copyTextToClipboard(exportError);
	if (copied) {
		toast.success(t("editor.exportStatus.errorCopied", "Error copied"));
	} else {
		toast.error(
			t(
				"editor.exportStatus.errorCopyFailed",
				"Couldn't copy. Select the error text and copy it manually.",
			),
		);
	}
}

type ExportSheetFooterProps = {
	state: SheetState;
	t: Translate;
	revealLabel: string;
	summary: string;
	isGifExport: boolean;
	hasPendingExportSave: boolean;
	exportedFilePath: string | null | undefined;
	onCancelExport: () => void;
	exportError: string | null;
	onClose: () => void;
	onRetrySave: () => void;
	onReveal: () => void;
	onDismissSettings: () => void;
	onStartExport: () => void;
};

/** The sheet's footer actions for its current state. */
export function ExportSheetFooter({
	state,
	t,
	revealLabel,
	summary,
	isGifExport,
	hasPendingExportSave,
	exportedFilePath,
	onCancelExport,
	exportError,
	onClose,
	onRetrySave,
	onReveal,
	onDismissSettings,
	onStartExport,
}: ExportSheetFooterProps) {
	switch (state) {
		case "exporting":
			return (
				<Button type="button" variant="ghost" onClick={onCancelExport}>
					{t("common.actions.cancel", "Cancel")}
				</Button>
			);
		case "error":
			return (
				<>
					<Button
						type="button"
						variant="ghost"
						className={LEADING_FOOTER_ACTION_CLASS}
						onClick={() => {
							copyExportError(t, exportError).catch((error: unknown) => {
								console.warn("Copying the export error failed:", error);
							});
						}}
					>
						<Copy />
						{t("editor.exportStatus.copyError", "Copy error")}
					</Button>
					{hasPendingExportSave ? (
						<>
							<Button type="button" variant="ghost" onClick={onClose}>
								{t("common.actions.close", "Close")}
							</Button>
							<Button type="button" onClick={onRetrySave}>
								{t("editor.actions.saveAgain", "Save again")}
							</Button>
						</>
					) : (
						<Button type="button" onClick={onClose}>
							{t("common.actions.close", "Close")}
						</Button>
					)}
				</>
			);
		case "done":
			return (
				<>
					<div className={cn("flex items-center gap-2", LEADING_FOOTER_ACTION_CLASS)}>
						<Button type="button" variant="ghost" onClick={onReveal}>
							<FolderSimple />
							{revealLabel}
						</Button>
						{exportedFilePath ? (
							<CopyExportButton filePath={exportedFilePath} t={t} />
						) : null}
					</div>
					<Button type="button" onClick={onClose}>
						{t("common.actions.done")}
					</Button>
				</>
			);
		default:
			return (
				<>
					<span className="me-auto min-w-0 truncate text-xs tabular-nums text-muted">
						{summary}
					</span>
					<Button type="button" variant="ghost" onClick={onDismissSettings}>
						{t("common.actions.cancel", "Cancel")}
					</Button>
					<Button type="button" onClick={onStartExport}>
						<DownloadSimple />
						{isGifExport
							? t("settings.export.exportGifButton", "Export GIF")
							: t("settings.export.exportButton", "Export video")}
					</Button>
				</>
			);
	}
}
