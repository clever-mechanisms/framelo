import { useEffect, useRef, useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { useExportController } from "../controllers/editorControllers";
import { useRevealLabel } from "../dashboard/preferences/useRevealLabel";
import { ExportSettingsMenu } from "../export/ExportSettingsMenu";
import { useExportDestination } from "../export/useExportDestination";
import { ExportSheetBody, useSheetView } from "./ExportSheetBody";
import { ExportSheetFooter, exportSummary } from "./ExportSheetFooter";
import { ExportTriggerButton } from "./ExportTriggerButton";
import { resolveExportProgressDisplay } from "./exportSheetProgress";

/** The header's Export button and the export sheet it opens (settings, progress, result). */
export function EditorExportMenu() {
	const { t, locale } = useI18n();
	const {
		settings: exportSettings,
		session: exportSession,
		dimensions: exportDimensions,
		status: exportStatus,
		hasCaptionsForSidecar,
		dialogActions,
		exportMessage,
	} = useExportController();
	const {
		handleOpenExportDropdown,
		handleExportDropdownClose,
		handleCancelExport,
		handleRetrySaveExport,
		handleStartExportFromDropdown,
		revealExportedFile,
	} = dialogActions;
	// Same wording as Preferences: "Show in Finder".
	const revealLabel = useRevealLabel();
	const {
		isExporting,
		exportProgress,
		exportError,
		showExportDropdown,
		setShowExportDropdown,
		exportedFilePath,
		hasPendingExportSave,
	} = exportSession;
	const { destination, selectDestination } = useExportDestination({
		open: showExportDropdown,
		isExporting,
		hasExportResult: Boolean(exportedFilePath) || hasPendingExportSave,
		settings: exportSettings,
		dimensions: exportDimensions,
	});
	const isGifExport = exportSettings.exportFormat === "gif";
	const summary = exportSummary(t, locale, exportSettings, exportDimensions);
	// A hairline under the title once the sheet's body scrolls (the footer always has one).
	const [bodyScrolled, setBodyScrolled] = useState(false);
	useEffect(() => {
		if (!showExportDropdown) setBodyScrolled(false);
	}, [showExportDropdown]);
	const progress = resolveExportProgressDisplay(t, exportProgress, exportStatus);
	const progressRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		// "Export video" leaves with the settings, so focus would fall to the page and
		// Escape would stop closing the sheet. Keep it inside, on the progress panel.
		if (!isExporting || !showExportDropdown) return;
		const node = progressRef.current;
		if (node && !node.closest('[role="dialog"]')?.contains(document.activeElement)) {
			node.focus({ preventScroll: true });
		}
	}, [isExporting, showExportDropdown]);

	const handleSheetOpenChange = (open: boolean) => {
		if (open) {
			handleOpenExportDropdown();
			return;
		}
		setShowExportDropdown(false);
	};
	const { state: sheetState, error: sheetError } = useSheetView(
		showExportDropdown,
		isExporting,
		exportError,
		exportedFilePath,
	);

	return (
		<>
			<ExportTriggerButton
				t={t}
				isExporting={isExporting}
				isSheetOpen={showExportDropdown}
				progress={progress}
				onOpen={handleOpenExportDropdown}
			/>
			<Dialog open={showExportDropdown} onOpenChange={handleSheetOpenChange}>
				<DialogContent
					aria-label={t("common.actions.export", "Export")}
					className="max-h-[calc(100vh-48px)] max-w-[640px] gap-0 overflow-hidden p-0"
				>
					<DialogHeader
						className={cn(
							"border-b px-6 pb-3 pt-5 transition-colors duration-150",
							bodyScrolled ? "border-separator" : "border-transparent",
						)}
					>
						<DialogTitle>{t("common.actions.export", "Export")}</DialogTitle>
					</DialogHeader>
					<div
						className="min-h-0 overflow-y-auto px-6 pb-6 pt-2"
						onScroll={(event) => setBodyScrolled(event.currentTarget.scrollTop > 0)}
					>
						<ExportSheetBody
							state={sheetState}
							t={t}
							progressRef={progressRef}
							exportPercentLabel={exportStatus.exportPercentLabel}
							exportingLabel={progress.exportingLabel}
							isProgressIndeterminate={progress.isProgressIndeterminate}
							progressValue={progress.progressValue}
							exportMessage={exportStatus.isExportInProgress ? exportMessage : null}
							progressCaption={progress.progressCaption}
							rendererCaption={progress.rendererCaption}
							exportError={sheetError}
							exportedFilePath={exportedFilePath}
							settingsMenu={
								<ExportSettingsMenu
									settings={exportSettings}
									dimensions={exportDimensions}
									destination={destination}
									onDestinationChange={selectDestination}
									showCaptionSidecarOption={hasCaptionsForSidecar}
								/>
							}
						/>
					</div>
					<DialogFooter className="gap-2 border-t border-separator px-6 py-4">
						<ExportSheetFooter
							state={sheetState}
							t={t}
							revealLabel={revealLabel}
							summary={summary}
							isGifExport={isGifExport}
							hasPendingExportSave={hasPendingExportSave}
							exportedFilePath={exportedFilePath}
							onCancelExport={handleCancelExport}
							exportError={sheetError}
							onClose={handleExportDropdownClose}
							onRetrySave={handleRetrySaveExport}
							onReveal={revealExportedFile}
							onDismissSettings={() => setShowExportDropdown(false)}
							onStartExport={handleStartExportFromDropdown}
						/>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	);
}
