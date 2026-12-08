import type { Translator } from "@/contexts/I18nContext";
import type {
	ExportBackendPreference,
	ExportEncodingMode,
	ExportProgress,
	ExportResult,
	ExportSettings,
} from "@/lib/exporter/types";
import type { PendingExportSave } from "./exportPersistence";
import type { ExportRunnerInput } from "./exportRunnerSupport";

export type Translate = Translator;

/** What a render used and measured, known before anything is saved. */
export interface RenderedExport {
	backendPreference: ExportBackendPreference;
	encodingMode: ExportEncodingMode;
	shadowIntensity: number;
	metrics: ExportResult["metrics"];
}

/** How a run that was not cancelled ended (errors untranslated). */
export type ExportRunEnd =
	| { outcome: "saved"; outputPath: string }
	| { outcome: "save-canceled" }
	| { outcome: "render-failed" | "save-failed" | "exception"; error: string };

/** Follows one export run from its start to its end. */
export interface ExportRunListener {
	/** The run passed its checks and starts now. */
	started: (settings: ExportSettings) => void;
	/** Every progress update the export sheet gets. */
	progress: (progress: ExportProgress) => void;
	/** The render finished, successfully or not. */
	rendered: (render: RenderedExport) => void;
	/** Awaited before the run settles. */
	finished: (end: ExportRunEnd) => Promise<void>;
}

/** The listener of runs started from the export sheet: nothing follows them. */
export const UNOBSERVED_EXPORT_RUN: ExportRunListener = Object.freeze({
	started: () => undefined,
	progress: () => undefined,
	rendered: () => undefined,
	finished: () => Promise.resolve(),
});

/** One export run's inputs, its cancel check and its listener. */
export interface ExportRun {
	input: ExportRunnerInput;
	videoPath: string;
	settings: ExportSettings;
	t: Translate;
	isCancelled: () => boolean;
	listener: ExportRunListener;
	showExportSuccessToast: (filePath: string) => void;
}

/** What the export sheet does once a run has finished. */
export interface ExportRunOutcome {
	keepDialogOpen: boolean;
}

export function gifOptionsOf(settings: ExportSettings) {
	return settings.format === "gif" ? settings.gif : undefined;
}

export async function discardCancelledTemp(pending: PendingExportSave): Promise<void> {
	if (!pending.tempFilePath) return;
	await window.electronAPI.discardExportedTemp(pending.tempFilePath).catch(() => undefined);
}
