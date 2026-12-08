import { ProgressBar } from "@heroui/react";
import { type ReactNode, type RefObject, useState } from "react";
import { CheckCircleIcon, FilmStrip, WarningCircleIcon } from "@/components/ui/icons";
import { fileNameOf, MiddleTruncate } from "@/components/ui/middle-truncate";
import type { Translator } from "@/contexts/I18nContext";
import { HINT_CLASS } from "../controls/primitives";

type Translate = Translator;

/** What the sheet shows: a running export, its error, its saved file, or the settings. */
export type SheetState = "exporting" | "error" | "done" | "settings";

function resolveSheetState(
	isExporting: boolean,
	exportError: string | null,
	exportedFilePath: string | null | undefined,
): SheetState {
	if (isExporting) return "exporting";
	if (exportError) return "error";
	if (exportedFilePath) return "done";
	return "settings";
}

type SheetView = { state: SheetState; error: string | null };

/**
 * What the sheet shows. Cancel and Close clear the export's state in the same update that
 * closes the sheet, so while it fades out it keeps showing what it showed when it was open,
 * instead of mounting the settings (and their "Export video" button) on the way out.
 */
export function useSheetView(
	open: boolean,
	isExporting: boolean,
	exportError: string | null,
	exportedFilePath: string | null | undefined,
): SheetView {
	const state = resolveSheetState(isExporting, exportError, exportedFilePath);
	const [shown, setShown] = useState<SheetView>({ state, error: exportError });
	if (open && (shown.state !== state || shown.error !== exportError)) {
		setShown({ state, error: exportError });
	}
	return open ? { state, error: exportError } : shown;
}

function Caption({ parts }: { parts: Array<string | null | undefined | false> }) {
	const text = parts.filter(Boolean).join(" · ");
	return text ? <p className="text-2xs tabular-nums text-muted">{text}</p> : null;
}

type ExportSheetBodyProps = {
	state: SheetState;
	t: Translate;
	progressRef: RefObject<HTMLDivElement | null>;
	exportPercentLabel: string;
	exportingLabel: string;
	isProgressIndeterminate: boolean;
	progressValue: number;
	exportMessage: string | null;
	progressCaption: string | null;
	rendererCaption: string | null;
	exportError: string | null;
	exportedFilePath: string | null | undefined;
	settingsMenu: ReactNode;
};

/** The sheet's body for its current state. */
export function ExportSheetBody({
	state,
	t,
	progressRef,
	exportPercentLabel,
	exportingLabel,
	isProgressIndeterminate,
	progressValue,
	exportMessage,
	progressCaption,
	rendererCaption,
	exportError,
	exportedFilePath,
	settingsMenu,
}: ExportSheetBodyProps) {
	switch (state) {
		case "exporting":
			return (
				<div
					ref={progressRef}
					tabIndex={-1}
					className="flex flex-col gap-2 text-foreground outline-none"
				>
					<div className="flex items-baseline justify-between gap-3">
						<p className="text-sm font-medium text-foreground">
							{t("editor.exportStatus.renderingFile", "Rendering your file.")}
						</p>
						<p className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">
							{exportPercentLabel}
						</p>
					</div>
					<ProgressBar
						aria-label={exportingLabel}
						isIndeterminate={isProgressIndeterminate}
						value={progressValue}
					>
						<ProgressBar.Track>
							<ProgressBar.Fill />
						</ProgressBar.Track>
					</ProgressBar>
					{exportMessage ? <p className={HINT_CLASS}>{exportMessage}</p> : null}
					<Caption parts={[progressCaption, rendererCaption]} />
				</div>
			);
		case "error":
			return (
				<div className="flex flex-col gap-2">
					<p className="flex items-center gap-2 text-sm font-semibold text-foreground">
						<WarningCircleIcon className="size-4 shrink-0 text-danger" />
						{t("editor.exportStatus.issue", "Export issue")}
					</p>
					<p className="select-text whitespace-pre-wrap break-words text-sm text-foreground">
						{exportError}
					</p>
					<Caption parts={[rendererCaption]} />
				</div>
			);
		case "done":
			return (
				<div className="flex flex-col gap-2">
					<p className="flex items-center gap-2 text-sm font-semibold text-foreground">
						<CheckCircleIcon className="size-4 shrink-0 text-success" />
						{t("editor.exportStatus.complete", "Export complete")}
					</p>
					<p className="text-sm text-muted">
						{t(
							"editor.exportStatus.savedSuccessfully",
							"Your file was saved successfully.",
						)}
					</p>
					<p
						className="flex min-w-0 items-center gap-2 rounded-xl bg-default px-3 py-2 text-xs text-foreground"
						title={exportedFilePath ?? undefined}
					>
						<FilmStrip className="size-4 shrink-0 text-muted" />
						<MiddleTruncate
							text={exportedFilePath ? fileNameOf(exportedFilePath) : ""}
						/>
					</p>
					<Caption parts={[rendererCaption]} />
				</div>
			);
		default:
			return settingsMenu;
	}
}
