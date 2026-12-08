import type { RefObject } from "react";
import { createElement, useCallback } from "react";
import { fileNameOf, MiddleTruncate } from "@/components/ui/middle-truncate";
import { toast } from "@/components/ui/toast";
import { type Translator, useI18n } from "@/contexts/I18nContext";
import type { SupportedMp4Dimensions } from "@/lib/exporter";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import type { EditorAudio } from "../audio/useVideoEditorAudio";
import { useRevealLabel } from "../dashboard/preferences/useRevealLabel";
import type { AppearanceState } from "../state/useAppearanceState";
import type { TimelineState } from "../state/useTimelineState";
import { summarizeErrorMessage } from "../videoEditorUtils";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";
import type { ExportOverrides } from "./exportOverrides";
import type { PendingExportSave } from "./exportPersistence";
import type { ExportSession } from "./useExportSession";
import type { ExportSettingsState } from "./useExportSettings";

export type ExportRunnerInput = {
	videoPath: string | null;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	/** Whether the preview plays now (read when an export starts). */
	readIsPlaying: () => boolean;
	appearance: AppearanceState;
	timeline: TimelineState;
	exportSettings: ExportSettingsState;
	exportSession: ExportSession;
	audio: EditorAudio;
	exportOverrides: ExportOverrides;
	/** The timeline the export renders, as the preview draws it. */
	renderTimeline: RenderTimeline;
	effectiveShowCursor: boolean;
	ensureSupportedMp4SourceDimensions: (
		frameRate: ExportSettingsState["mp4FrameRate"],
	) => Promise<SupportedMp4Dimensions>;
	captionSidecarPayload?: PendingExportSave["captionSidecar"];
	remountPreview: () => void;
};

/**
 * An export error nothing else shows. While the export sheet is open on the error, the sheet is
 * the only place it appears: callers skip this then, so no toast repeats it (RULES.md "Toasts").
 */
export function showExportErrorToast(message: string) {
	const summary = summarizeErrorMessage(message);
	toast.error(summary, {
		description: summary === message ? undefined : message,
		duration: 20_000,
	});
}

async function revealExportInFolder(filePath: string, t: Translator): Promise<void> {
	const result = await window.electronAPI.revealInFolder(filePath);
	if (!result.success) {
		toast.error(
			result.error ||
				result.message ||
				t("editor.exportStatus.revealFailed", "Failed to reveal item in folder."),
		);
	}
}

export function useExportSuccessToast() {
	const { t } = useI18n();
	// Same wording as the export sheet and Preferences ("Show in Finder").
	const revealLabel = useRevealLabel();
	return useCallback(
		(filePath: string) => {
			// A one-line title; the file name (its end kept, the middle cut) is the description,
			// with the full path in its tooltip.
			toast.success(t("editor.exportStatus.complete", "Export complete"), {
				description: createElement(
					"span",
					{ title: filePath, className: "flex min-w-0" },
					createElement(MiddleTruncate, { text: fileNameOf(filePath) }),
				),
				action: {
					label: revealLabel,
					onClick: () => {
						revealExportInFolder(filePath, t).catch((error: unknown) => {
							toast.error(
								t(
									"editor.exportStatus.revealFailedWithMessage",
									"Failed to reveal item in folder: {{message}}",
									{ message: String(error) },
								),
							);
						});
					},
				},
			});
		},
		[t, revealLabel],
	);
}
