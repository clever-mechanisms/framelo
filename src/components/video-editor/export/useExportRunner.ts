import { useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";
import type { ExportSettings } from "@/lib/exporter/types";
import {
	type ExportRun,
	type ExportRunListener,
	type Translate,
	UNOBSERVED_EXPORT_RUN,
} from "./exportRun";
import { type ExportRunnerInput, useExportSuccessToast } from "./exportRunnerSupport";
import { runExport } from "./runExport";

/** Why an export cannot start while the recording's audio is still being found, or null. */
function sourceAudioBlocker({ input, settings, t }: Pick<ExportRun, "input" | "settings" | "t">) {
	const status = input.audio.sourceAudioFallbackStatus;
	if (settings.format !== "mp4" || status === "ready") return null;
	if (status === "error") {
		return t(
			"editor.exportStatus.audioLoadFailed",
			"Could not load recording audio. Reopen the recording before exporting.",
		);
	}
	return t(
		"editor.exportStatus.audioLoading",
		"Audio is still loading. Try exporting again in a moment.",
	);
}

/** Where the preview was before the export paused it. */
interface PlaybackState {
	video: HTMLVideoElement;
	wasPlaying: boolean;
	restoreTime: number;
}

async function restorePlayback(run: ExportRun, playback: PlaybackState): Promise<void> {
	if (playback.wasPlaying) {
		await run.input.videoPlaybackRef.current?.play().catch(() => undefined);
	} else {
		playback.video.currentTime = playback.restoreTime;
	}
}

/** An export that threw: the sheet reopens on the error (no toast repeats it). */
async function reportExportException(run: ExportRun, error: unknown): Promise<void> {
	console.error("Export error:", error);
	const errorMessage =
		error instanceof Error
			? error.message
			: run.t("editor.exportStatus.unknownError", "Unknown error");
	await run.listener.finished({ outcome: "exception", error: errorMessage });
	run.input.exportSession.setExportError(errorMessage);
}

/**
 * Pauses the preview, runs the export and restores playback. Returns whether the export sheet
 * stays open afterwards.
 */
async function runExportSession(run: ExportRun, playback: PlaybackState): Promise<boolean> {
	try {
		if (playback.wasPlaying) {
			run.input.videoPlaybackRef.current?.pause();
		}
		const outcome = await runExport(run);
		if (!outcome) return false;
		await restorePlayback(run, playback);
		return outcome.keepDialogOpen;
	} catch (error) {
		if (run.isCancelled()) return false;
		await reportExportException(run, error);
		return true;
	}
}

/**
 * After a run: a run cancelled from the sheet puts the preview back where it was; a run that
 * was not replaced by a newer one closes or keeps the sheet and remounts the preview.
 */
async function settleExportRun(
	run: ExportRun,
	runId: number,
	playback: PlaybackState,
	keepDialogOpen: boolean,
): Promise<void> {
	const { exportSession, videoPlaybackRef, remountPreview } = run.input;
	const { exportRunIdRef, cancelledExportRunIdRef } = exportSession;
	const explicitlyCancelled = cancelledExportRunIdRef.current === runId;
	if (explicitlyCancelled && exportRunIdRef.current === runId + 1) {
		playback.video.currentTime = playback.restoreTime;
		if (playback.wasPlaying) {
			await videoPlaybackRef.current?.play().catch(() => undefined);
		}
		return;
	}
	if (run.isCancelled()) return;
	exportSession.setIsExporting(false);
	exportSession.exporterRef.current = null;
	exportSession.setShowExportDropdown(keepDialogOpen);
	remountPreview();
}

/** Shows why an export cannot start; otherwise returns the source it exports. */
function checkExportCanStart(
	input: ExportRunnerInput,
	settings: ExportSettings,
	t: Translate,
): { videoPath: string; video: HTMLVideoElement } | null {
	if (!input.videoPath) {
		toast.error(t("editor.exportStatus.noVideoLoaded", "No video loaded"));
		return null;
	}
	const video = input.videoPlaybackRef.current?.video;
	if (!video) {
		toast.error(t("editor.exportStatus.videoNotReady", "Video not ready"));
		return null;
	}
	const audioBlocker = sourceAudioBlocker({ input, settings, t });
	if (audioBlocker) {
		toast.error(audioBlocker);
		return null;
	}
	return { videoPath: input.videoPath, video };
}

/** Starts exports over `input` (memoized by the caller: `handleExport` changes with it). */
export function useExportRunner(input: ExportRunnerInput) {
	const showExportSuccessToast = useExportSuccessToast();
	const { t } = useI18n();

	const handleExport = useCallback(
		async (
			settings: ExportSettings,
			listener: ExportRunListener = UNOBSERVED_EXPORT_RUN,
		): Promise<void> => {
			const current = input;
			const source = checkExportCanStart(current, settings, t);
			if (!source) return;
			const { exportSession } = current;
			const { exportRunIdRef } = exportSession;

			const exportRunId = exportRunIdRef.current + 1;
			exportRunIdRef.current = exportRunId;
			exportSession.cancelledExportRunIdRef.current = null;

			exportSession.setIsExporting(true);
			exportSession.setExportProgress(null);
			exportSession.setExportError(null);
			exportSession.clearPendingExportSave();
			listener.started(settings);
			const run: ExportRun = {
				input: current,
				videoPath: source.videoPath,
				settings,
				t,
				isCancelled: () => exportRunIdRef.current !== exportRunId,
				listener,
				showExportSuccessToast,
			};
			const playback: PlaybackState = {
				video: source.video,
				wasPlaying: current.readIsPlaying(),
				restoreTime: source.video.currentTime,
			};

			let keepExportDialogOpen = false;
			try {
				keepExportDialogOpen = await runExportSession(run, playback);
			} finally {
				await settleExportRun(run, exportRunId, playback, keepExportDialogOpen);
			}
		},
		[input, showExportSuccessToast, t],
	);

	return useMemo(
		() => ({ handleExport, showExportSuccessToast }),
		[handleExport, showExportSuccessToast],
	);
}
