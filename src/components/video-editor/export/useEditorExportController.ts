import { useEffect, useMemo } from "react";
import { useI18n } from "@/contexts/I18nContext";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { CaptionSidecarFormat, CaptionSidecarPayload } from "../../../../shared/ipc/types";
import type { EditorAudio } from "../audio/useVideoEditorAudio";
import {
	useEditorAppearance,
	useEditorProject,
	useEditorRefs,
	useEditorTimeline,
	useEffectiveShowCursor,
} from "../state/editorStore";
import type { ExportOverrides } from "./exportOverrides";
import type { ExportRunnerInput } from "./exportRunnerSupport";
import { useExportDialogActions } from "./useExportDialogActions";
import { useExportDimensions } from "./useExportDimensions";
import { useExportMessages } from "./useExportMessages";
import { useExportRunner } from "./useExportRunner";
import { type ExportSession, useExportSession } from "./useExportSession";
import { useExportSettings } from "./useExportSettings";
import { useExportStatusViewModel } from "./useExportStatusViewModel";

/** Cancels a running export and drops an unsaved one when the editor closes. */
function useCancelExportOnUnmount(session: ExportSession) {
	const { exporterRef, exportRunIdRef, pendingExportSaveRef } = session;
	useEffect(() => {
		return () => {
			exportRunIdRef.current += 1;
			exporterRef.current?.cancel();
			exporterRef.current = null;
			const pending = pendingExportSaveRef.current;
			pendingExportSaveRef.current = null;
			if (pending?.tempFilePath && typeof window !== "undefined") {
				void window.electronAPI.discardExportedTemp(pending.tempFilePath);
			}
		};
	}, [exportRunIdRef, exporterRef, pendingExportSaveRef]);
}

/**
 * Sidecar availability depends on projected caption cues existing, not on whether burn-in
 * captions are enabled, so a video without burned-in captions can still ship an `.srt`/`.vtt`.
 */
export function resolveCaptionSidecarExport(options: {
	projectedCues: CaptionSidecarPayload["cues"];
	includeCaptionSidecar: boolean;
	format: CaptionSidecarFormat;
}): {
	hasCaptionsForSidecar: boolean;
	captionSidecarPayload?: CaptionSidecarPayload;
} {
	const hasCaptionsForSidecar = options.projectedCues.length > 0;
	return {
		hasCaptionsForSidecar,
		captionSidecarPayload:
			hasCaptionsForSidecar && options.includeCaptionSidecar
				? { format: options.format, cues: options.projectedCues }
				: undefined,
	};
}

/**
 * The export over the editor store: its settings, the running export, the output size and the
 * sheet's actions. `editing` is what the export renders and mixes (the timeline editing
 * controller's). One object until one of its members changes.
 */
export function useEditorExportController(
	exportOverrides: ExportOverrides,
	editing: {
		audio: EditorAudio;
		renderTimeline: RenderTimeline;
		effectiveCaptionRegions: readonly Pick<CaptionCue, "startMs" | "endMs" | "text">[];
	},
) {
	const { t } = useI18n();
	const { videoPath } = useEditorProject();
	const { videoPlaybackRef, remountPreview, readLatest } = useEditorRefs();
	const appearance = useEditorAppearance();
	const timeline = useEditorTimeline();
	const effectiveShowCursor = useEffectiveShowCursor();
	const settings = useExportSettings(editing.effectiveCaptionRegions);
	const session = useExportSession();
	const dimensions = useExportDimensions(settings.mp4FrameRate);
	useCancelExportOnUnmount(session);
	const { captionSidecarCues, includeCaptionSidecar, captionSidecarFormat } = settings;
	const { hasCaptionsForSidecar, captionSidecarPayload } = useMemo(
		() =>
			resolveCaptionSidecarExport({
				projectedCues: captionSidecarCues,
				includeCaptionSidecar,
				format: captionSidecarFormat,
			}),
		[captionSidecarCues, includeCaptionSidecar, captionSidecarFormat],
	);
	const { audio, renderTimeline } = editing;
	const { ensureSupportedMp4SourceDimensions } = dimensions;
	const runnerInput = useMemo<ExportRunnerInput>(
		() => ({
			videoPath,
			videoPlaybackRef,
			readIsPlaying: () => readLatest().playback.isPlaying,
			appearance,
			timeline,
			exportSettings: settings,
			exportSession: session,
			audio,
			exportOverrides,
			renderTimeline,
			effectiveShowCursor,
			ensureSupportedMp4SourceDimensions,
			captionSidecarPayload,
			remountPreview,
		}),
		[
			videoPath,
			videoPlaybackRef,
			readLatest,
			appearance,
			timeline,
			settings,
			session,
			audio,
			exportOverrides,
			renderTimeline,
			effectiveShowCursor,
			ensureSupportedMp4SourceDimensions,
			captionSidecarPayload,
			remountPreview,
		],
	);
	const { handleExport } = useExportRunner(runnerInput);
	const dialogActions = useExportDialogActions({
		videoPath,
		videoPlaybackRef,
		hasCaptionsForSidecar,
		settings,
		session,
		handleExport,
	});
	const status = useExportStatusViewModel({ t, session, settings });
	const exportMessage = useExportMessages({
		t,
		active: status.isExportInProgress,
	});

	return useMemo(
		() => ({
			dialogActions,
			status,
			exportMessage,
			handleExport,
			settings,
			session,
			dimensions,
			hasCaptionsForSidecar,
		}),
		[
			dialogActions,
			status,
			exportMessage,
			handleExport,
			settings,
			session,
			dimensions,
			hasCaptionsForSidecar,
		],
	);
}

/** The export actions and status as the editor root hands them to the export sheet. */
export type EditorExportController = ReturnType<typeof useEditorExportController>;
