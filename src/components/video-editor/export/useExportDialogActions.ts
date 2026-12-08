import { type RefObject, useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import { type Translator, useI18n } from "@/contexts/I18nContext";
import type { ExportFormat, ExportSettings } from "@/lib/exporter";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";
import type { PendingExportSave } from "./exportPersistence";
import { resolveExportStartSettings } from "./exportStartSettings";
import type { ExportSession } from "./useExportSession";
import type { ExportSettingsState } from "./useExportSettings";

type Translate = Translator;

type UseExportDialogActionsInput = {
	videoPath: string | null;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	hasCaptionsForSidecar: boolean;
	settings: ExportSettingsState;
	session: ExportSession;
	handleExport: (settings: ExportSettings) => Promise<void>;
};

/** Saves an export that is already rendered: its temp file, else its in-memory buffer. */
async function savePendingExport(
	pendingSave: PendingExportSave,
	t: Translate,
): Promise<{ success: boolean; path?: string; message?: string; canceled?: boolean }> {
	if (pendingSave.tempFilePath) {
		return window.electronAPI.finalizeExportedVideo({
			tempPath: pendingSave.tempFilePath,
			fileName: pendingSave.fileName,
			outputPath: null,
			captionSidecar: pendingSave.captionSidecar,
		});
	}
	if (pendingSave.arrayBuffer) {
		return window.electronAPI.saveExportedVideo(
			pendingSave.arrayBuffer,
			pendingSave.fileName,
			pendingSave.captionSidecar,
		);
	}
	return {
		success: false,
		message: t("editor.exportStatus.noPendingSave", "No pending export to save"),
	};
}

export function useExportDialogActions({
	videoPath,
	videoPlaybackRef,
	hasCaptionsForSidecar,
	settings,
	session,
	handleExport,
}: UseExportDialogActionsInput) {
	const { t } = useI18n();
	const saveCanceledMessage = t(
		"editor.exportStatus.saveCanceledRetry",
		"Save dialog canceled. Click {{action}} to save without re-rendering.",
		{ action: t("editor.actions.saveAgain", "Save again") },
	);
	const noVideoMessage = t("editor.exportStatus.noVideoLoaded", "No video loaded");
	const handleOpenExportDropdown = useCallback(() => {
		if (!videoPath) {
			toast.error(noVideoMessage);
			return;
		}

		if (session.hasPendingExportSave) {
			session.setShowExportDropdown(true);
			session.setExportError(saveCanceledMessage);
			return;
		}
		session.setShowExportDropdown(true);
		session.setExportProgress(null);
		session.setExportError(null);
		session.setExportedFilePath(undefined);
	}, [videoPath, session, noVideoMessage, saveCanceledMessage]);

	const resolveCurrentSettings = useCallback(
		(exportFormat: ExportFormat = settings.exportFormat) => {
			const video = videoPlaybackRef.current?.video;
			if (!videoPath) {
				toast.error(noVideoMessage);
				return null;
			}
			if (!video) {
				toast.error(t("editor.exportStatus.videoNotReady", "Video not ready"));
				return null;
			}
			if (video.videoWidth <= 0 || video.videoHeight <= 0) {
				toast.error(
					t("editor.exportStatus.metadataLoading", "Video metadata is still loading"),
				);
				return null;
			}

			return resolveExportStartSettings({
				exportFormat,
				includeCaptionSidecar: hasCaptionsForSidecar && settings.includeCaptionSidecar,
				exportEncodingMode: settings.exportEncodingMode,
				exportQuality: settings.exportQuality,
				mp4FrameRate: settings.mp4FrameRate,
				exportVideoCodec: settings.exportVideoCodec,
				gifFrameRate: settings.gifFrameRate,
				gifSize: settings.gifSize,
			});
		},
		[videoPath, videoPlaybackRef, hasCaptionsForSidecar, settings, noVideoMessage, t],
	);

	const handleStartExportFromDropdown = useCallback(() => {
		const resolvedSettings = resolveCurrentSettings();
		if (!resolvedSettings) return;
		session.setExportError(null);
		session.setExportedFilePath(undefined);
		session.setShowExportDropdown(true);
		void handleExport(resolvedSettings);
	}, [resolveCurrentSettings, session, handleExport]);

	const handleCancelExport = useCallback(() => {
		if (!session.isExporting) return;
		session.cancelledExportRunIdRef.current = session.exportRunIdRef.current;
		session.exportRunIdRef.current += 1;
		session.exporterRef.current?.cancel();
		session.exporterRef.current = null;
		toast.info(t("editor.exportStatus.exportCanceled", "Export canceled"));
		session.clearPendingExportSave();
		session.setShowExportDropdown(false);
		session.setIsExporting(false);
		session.setExportProgress(null);
		session.setExportError(null);
		session.setExportedFilePath(undefined);
	}, [session, t]);

	const handleExportDropdownClose = useCallback(() => {
		session.clearPendingExportSave();
		session.setShowExportDropdown(false);
		session.setExportProgress(null);
		session.setExportError(null);
	}, [session]);

	const handleRetrySaveExport = useCallback(async () => {
		const pendingSave = session.pendingExportSaveRef.current;
		if (!pendingSave) return;

		const saveResult = await savePendingExport(pendingSave, t);

		// The sheet stays open on every outcome and shows it itself, so no toast repeats it.
		if (saveResult.canceled) {
			session.setExportError(saveCanceledMessage);
			return;
		}
		if (saveResult.success && saveResult.path) {
			session.pendingExportSaveRef.current = null;
			session.setHasPendingExportSave(false);
			session.setExportError(null);
			session.setExportedFilePath(saveResult.path);
			session.setShowExportDropdown(true);
			return;
		}

		const errorMessage =
			saveResult.message || t("editor.exportStatus.saveFailed", "Failed to save video");
		session.setExportError(errorMessage);
	}, [session, saveCanceledMessage, t]);

	const revealExportedFile = useCallback(async () => {
		if (!session.exportedFilePath) return;
		try {
			const result = await window.electronAPI.revealInFolder(session.exportedFilePath);
			if (!result.success) {
				toast.error(
					result.error ||
						result.message ||
						t("editor.exportStatus.revealFailed", "Failed to reveal item in folder."),
				);
			}
		} catch (error) {
			toast.error(
				t(
					"editor.exportStatus.revealFailedWithMessage",
					"Failed to reveal item in folder: {{message}}",
					{ message: String(error) },
				),
			);
		}
	}, [session.exportedFilePath, t]);

	return useMemo(
		() => ({
			handleOpenExportDropdown,
			handleStartExportFromDropdown,
			handleCancelExport,
			handleExportDropdownClose,
			handleRetrySaveExport,
			revealExportedFile,
		}),
		[
			handleOpenExportDropdown,
			handleStartExportFromDropdown,
			handleCancelExport,
			handleExportDropdownClose,
			handleRetrySaveExport,
			revealExportedFile,
		],
	);
}
