import { useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";
import { DEFAULT_WEBCAM_TIME_OFFSET_MS } from "@/lib/scene/model/webcam";
import { useEditorAppearance, useEditorProject } from "../state/editorStore";
import { webcamFootage } from "../state/openSource";

/** The webcam offset a session records: the given one, else the current one; none without a webcam. */
function sessionWebcamOffsetMs(
	webcamPath: string | null,
	offset: number | undefined,
	currentOffsetMs: number,
): number {
	if (!webcamPath) return DEFAULT_WEBCAM_TIME_OFFSET_MS;
	if (Number.isFinite(offset)) return offset ?? DEFAULT_WEBCAM_TIME_OFFSET_MS;
	return currentOffsetMs;
}

/**
 * Keeps the main process's recording session in step with the editor's video and webcam footage,
 * and the actions that add or remove webcam footage.
 */
export function useProjectWebcamSource(currentSourcePath: string | null) {
	const { t } = useI18n();
	const { currentProjectPath } = useEditorProject();
	const appearance = useEditorAppearance();
	const { setWebcam } = appearance;
	const webcamTimeOffsetMs = appearance.settings.webcam.timeOffsetMs;

	const syncRecordingSessionWebcam = useCallback(
		async (webcamPath: string | null, offset?: number) => {
			if (!currentSourcePath || !window.electronAPI.setCurrentRecordingSession) return;
			await window.electronAPI.setCurrentRecordingSession(
				{
					videoPath: currentSourcePath,
					webcamPath,
					timeOffsetMs: sessionWebcamOffsetMs(webcamPath, offset, webcamTimeOffsetMs),
				},
				{ preserveProjectPath: Boolean(currentProjectPath) },
			);
		},
		[currentSourcePath, currentProjectPath, webcamTimeOffsetMs],
	);
	const syncActiveVideoSource = useCallback(
		async (sourcePath: string, webcamPath?: string | null) => {
			if (webcamPath) {
				await window.electronAPI.setCurrentRecordingSession(
					{
						videoPath: sourcePath,
						webcamPath,
						timeOffsetMs: webcamTimeOffsetMs,
					},
					{ preserveProjectPath: Boolean(currentProjectPath) },
				);
			} else
				await window.electronAPI.setCurrentVideoPath(sourcePath, {
					preserveProjectPath: Boolean(currentProjectPath),
				});
		},
		[webcamTimeOffsetMs, currentProjectPath],
	);
	const handleUploadWebcam = useCallback(async () => {
		const result = await window.electronAPI.openVideoFilePicker();
		if (!result.success || !result.path) return;
		const sourcePath = result.path;
		setWebcam((previous) => ({
			...previous,
			...webcamFootage(sourcePath, DEFAULT_WEBCAM_TIME_OFFSET_MS),
		}));
		await syncRecordingSessionWebcam(result.path, DEFAULT_WEBCAM_TIME_OFFSET_MS);
		toast.success(t("settings.effects.webcamFootageAdded"));
	}, [setWebcam, syncRecordingSessionWebcam, t]);
	const handleClearWebcam = useCallback(async () => {
		setWebcam((previous) => ({
			...previous,
			...webcamFootage(null, DEFAULT_WEBCAM_TIME_OFFSET_MS),
		}));
		await syncRecordingSessionWebcam(null);
		toast.success(t("settings.effects.webcamFootageRemoved"));
	}, [setWebcam, syncRecordingSessionWebcam, t]);

	return useMemo(
		() => ({ syncActiveVideoSource, handleUploadWebcam, handleClearWebcam }),
		[syncActiveVideoSource, handleUploadWebcam, handleClearWebcam],
	);
}
