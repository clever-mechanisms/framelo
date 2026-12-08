import { ProgressCircle } from "@heroui/react";
import { ExportIcon } from "@phosphor-icons/react";
import type { CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import type { Translator } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import type { ExportProgressDisplay } from "./exportSheetProgress";

/** One label of the header trigger: a 16px icon or spinner and its text, stacked in one cell. */
const TRIGGER_LABEL_CLASS =
	"col-start-1 row-start-1 inline-flex items-center gap-2 whitespace-nowrap tabular-nums";

const PROGRESS_CIRCLE_STYLE = {
	"--progress-circle-stroke": "currentColor",
	"--progress-circle-track-stroke": "color-mix(in srgb, currentColor 30%, transparent)",
} as CSSProperties;

type ExportTriggerButtonProps = {
	t: Translator;
	isExporting: boolean;
	isSheetOpen: boolean;
	progress: ExportProgressDisplay;
	onOpen: () => void;
};

/** The header's Export button; while an export runs it shows a spinner and the percentage. */
export function ExportTriggerButton({
	t,
	isExporting,
	isSheetOpen,
	progress,
	onOpen,
}: ExportTriggerButtonProps) {
	const { exportingLabel, showTriggerPercent, progressValue, triggerExportingText } = progress;
	return (
		<Button
			type="button"
			size="sm"
			onClick={onOpen}
			aria-haspopup="dialog"
			aria-expanded={isSheetOpen}
			className="gap-2 px-4"
		>
			{/* Every label the trigger can show sits in one grid cell, the hidden ones
			    invisible: the widest sets the width, so the header doesn't shift when an
			    export starts or while its percentage counts, in any language. */}
			<span className="grid place-items-center">
				<span aria-hidden="true" className={cn(TRIGGER_LABEL_CLASS, "invisible")}>
					<span className="size-4" />
					{t("editor.exportStatus.exportingPercent", "Exporting {{percent}}%", {
						percent: 100,
					})}
				</span>
				<span aria-hidden="true" className={cn(TRIGGER_LABEL_CLASS, "invisible")}>
					<span className="size-4" />
					{exportingLabel}
				</span>
				{isExporting ? (
					<span className={TRIGGER_LABEL_CLASS}>
						{/* Hidden: the label already gives the percentage. */}
						<span aria-hidden="true" className="inline-flex">
							<ProgressCircle
								aria-label={exportingLabel}
								isIndeterminate={!showTriggerPercent}
								value={progressValue}
								size="sm"
								style={PROGRESS_CIRCLE_STYLE}
							>
								<ProgressCircle.Track className="size-4">
									<ProgressCircle.TrackCircle />
									<ProgressCircle.FillCircle />
								</ProgressCircle.Track>
							</ProgressCircle>
						</span>
						{triggerExportingText}
					</span>
				) : (
					<span className={TRIGGER_LABEL_CLASS}>
						<ExportIcon className="size-4" />
						{t("common.actions.export", "Export")}
					</span>
				)}
			</span>
		</Button>
	);
}
