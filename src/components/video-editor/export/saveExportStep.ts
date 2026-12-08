import { toast } from "@/components/ui/toast";
import type { ExportResult } from "@/lib/exporter/types";
import { type PendingExportSave, saveExportBlob } from "./exportPersistence";
import { discardCancelledTemp, type ExportRun, type ExportRunOutcome } from "./exportRun";
import { showExportErrorToast } from "./exportRunnerSupport";

type SaveResult = {
	success: boolean;
	path?: string;
	message?: string;
	canceled?: boolean;
};

/**
 * Moves the finished export into place (or saves its Blob) and returns how the save went,
 * plus what a retry needs; null when the run was cancelled meanwhile.
 */
export async function saveRenderedExport(
	run: ExportRun,
	result: ExportResult,
	fileName: string,
): Promise<{ saveResult: SaveResult; pendingOnCancel: PendingExportSave } | null> {
	const { exportOverrides, captionSidecarPayload } = run.input;
	const captionSidecar =
		run.settings.includeCaptionSidecar && captionSidecarPayload
			? captionSidecarPayload
			: undefined;
	const { outputPath } = exportOverrides;

	if (result.tempFilePath) {
		// Preferred path: main process already holds the finished MP4 on
		// disk, so we just ask it to move the temp file into place. This
		// avoids ever allocating a multi-GiB ArrayBuffer in the renderer.
		const pending: PendingExportSave = {
			fileName,
			tempFilePath: result.tempFilePath,
			captionSidecar,
		};
		const saveResult = await window.electronAPI.finalizeExportedVideo({
			tempPath: result.tempFilePath,
			fileName,
			outputPath: outputPath || null,
			captionSidecar,
		});
		if (run.isCancelled()) {
			await discardCancelledTemp(pending);
			return null;
		}
		return { saveResult, pendingOnCancel: pending };
	}
	if (result.blob) {
		// Legacy fallback: some export paths still surface a Blob, but in
		// Electron we stream it into a temp file first so save/finalize
		// never requires a giant renderer ArrayBuffer.
		const blobSave = await saveExportBlob(result.blob, fileName, outputPath, captionSidecar);
		if (run.isCancelled()) {
			await discardCancelledTemp(blobSave.pendingSave);
			return null;
		}
		return { saveResult: blobSave.saveResult, pendingOnCancel: blobSave.pendingSave };
	}
	return {
		saveResult: {
			success: false,
			message: run.t("editor.exportStatus.noOutput", "Export produced no output"),
		},
		pendingOnCancel: { fileName },
	};
}

/** The save dialog was dismissed: keep the export so it can be saved without re-rendering. */
async function handleSaveCanceled(
	run: ExportRun,
	pendingOnCancel: PendingExportSave,
): Promise<ExportRunOutcome> {
	const { t } = run;
	const { pendingExportSaveRef, setHasPendingExportSave, setExportError } =
		run.input.exportSession;
	await run.listener.finished({ outcome: "save-canceled" });
	pendingExportSaveRef.current = pendingOnCancel;
	setHasPendingExportSave(true);
	setExportError(
		t(
			"editor.exportStatus.saveCanceledRetry",
			"Save dialog canceled. Click {{action}} to save without re-rendering.",
			{ action: t("editor.actions.saveAgain", "Save again") },
		),
	);
	toast.info(
		t(
			"editor.exportStatus.saveCanceledNoReexport",
			"Save canceled. You can save again without re-exporting.",
		),
	);
	return { keepDialogOpen: true };
}

async function handleSaved(run: ExportRun, path: string): Promise<ExportRunOutcome> {
	await run.listener.finished({ outcome: "saved", outputPath: path });
	run.showExportSuccessToast(path);
	run.input.exportSession.setExportedFilePath(path);
	return { keepDialogOpen: false };
}

async function handleSaveFailed(
	run: ExportRun,
	saveResult: SaveResult,
	pendingOnCancel: PendingExportSave,
): Promise<ExportRunOutcome> {
	const { pendingExportSaveRef, setHasPendingExportSave, setExportError } =
		run.input.exportSession;
	await run.listener.finished({
		outcome: "save-failed",
		error: saveResult.message || "Failed to save video",
	});
	const saveError =
		saveResult.message || run.t("editor.exportStatus.saveFailed", "Failed to save video");
	setExportError(saveError);
	// Keep the pending-save entry so the user can retry without
	// re-rendering. The temp file is still on disk (the main
	// process only moves/deletes it on success) and the
	// ArrayBuffer fallback still references its in-memory blob.
	if (pendingOnCancel.tempFilePath || pendingOnCancel.arrayBuffer) {
		pendingExportSaveRef.current = pendingOnCancel;
		setHasPendingExportSave(true);
		return { keepDialogOpen: true };
	}
	// The sheet closes, so the error needs a toast; otherwise the sheet shows it.
	showExportErrorToast(saveError);
	return { keepDialogOpen: false };
}

export async function handleRenderFailed(
	run: ExportRun,
	result: ExportResult,
): Promise<ExportRunOutcome> {
	await run.listener.finished({
		outcome: "render-failed",
		error: result.error || "Export failed",
	});
	const exportError = result.error || run.t("editor.exportStatus.exportFailed", "Export failed");
	// The sheet reopens on the error, so no toast repeats it.
	run.input.exportSession.setExportError(exportError);
	return { keepDialogOpen: true };
}

export function handleSaveOutcome(
	run: ExportRun,
	{ saveResult, pendingOnCancel }: { saveResult: SaveResult; pendingOnCancel: PendingExportSave },
): Promise<ExportRunOutcome> {
	if (saveResult.canceled) return handleSaveCanceled(run, pendingOnCancel);
	if (saveResult.success && saveResult.path) return handleSaved(run, saveResult.path);
	return handleSaveFailed(run, saveResult, pendingOnCancel);
}
