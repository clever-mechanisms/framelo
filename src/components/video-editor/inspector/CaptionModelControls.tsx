import { ProgressBar } from "@heroui/react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Check, DownloadSimple, Trash, X } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import type {
	WhisperModelDeleteTarget,
	WhisperModelId,
	WhisperModelStatusEntry,
	WhisperModelTier,
} from "../../../../shared/ipc/types";
import { FineTune } from "../controls/FineTune";
import { HINT_CLASS } from "../controls/primitives";

type WhisperModelDownloadStatus = "idle" | "downloading" | "downloaded" | "error";
type TranslateSettings = ReturnType<typeof useScopedT>;

const BUTTON_CLASS = "w-full";
const TIER_FALLBACKS: Record<WhisperModelTier, { label: string; description: string }> = {
	fast: { label: "Fast", description: "Compact & quick" },
	recommended: { label: "Recommended", description: "Best balance" },
	best: { label: "Best", description: "Highest accuracy" },
};

const formatModelSizeMb = (sizeBytes: number) => `${Math.round(sizeBytes / 1_000_000)} MB`;
const getFileBaseName = (filePath: string) => filePath.split(/[\\/]/).pop() || filePath;

type CaptionModelControlsProps = {
	whisperModelPath?: string | null;
	whisperModelDownloadStatus: WhisperModelDownloadStatus;
	whisperModelDownloadProgress: number;
	whisperModels: readonly WhisperModelStatusEntry[];
	legacySmallModel?: { exists: boolean; path: string } | null;
	selectedModelId: WhisperModelId;
	downloadingModelId: WhisperModelId | null;
	isGeneratingCaptions: boolean;
	captionCueCount: number;
	onSelectWhisperModel?: (target: WhisperModelDeleteTarget) => void;
	onGenerateAutoCaptions?: () => void;
	onClearAutoCaptions?: () => void;
	onDownloadWhisperModel?: (modelId?: WhisperModelId) => void;
	onCancelWhisperModelDownload?: (modelId?: WhisperModelId) => void;
	onDeleteWhisperModel?: (target?: WhisperModelDeleteTarget) => void;
};

function captionCountText(tSettings: TranslateSettings, captionCueCount: number): string {
	if (captionCueCount === 0) {
		return tSettings(
			"captions.countNone",
			"Captions are made on this computer from what is said in the video.",
		);
	}
	if (captionCueCount === 1) {
		return tSettings(
			"captions.countOne",
			"1 caption on the timeline. Click it to edit its text.",
		);
	}
	return tSettings(
		"captions.countMany",
		"{{count}} captions on the timeline. Click one to edit its text.",
		{ count: captionCueCount },
	);
}

/** The line under the caption actions: the caption count, or what the speech model needs. */
function captionModelStatusText(
	tSettings: TranslateSettings,
	whisperModelPath: string | null | undefined,
	whisperModelDownloadStatus: WhisperModelDownloadStatus,
	captionCueCount: number,
): string {
	if (whisperModelPath) return captionCountText(tSettings, captionCueCount);
	if (whisperModelDownloadStatus === "error") {
		return tSettings(
			"captions.modelError",
			"The speech model could not be downloaded. Check your connection and try again.",
		);
	}
	if (captionCueCount > 0) return captionCountText(tSettings, captionCueCount);
	return tSettings(
		"captions.modelMissing",
		"Captions are made on this computer. Download the speech model once to start.",
	);
}

function ModelPickerRow({
	selected,
	title,
	sizeText,
	subtitle,
	onSelect,
	trailing,
}: {
	selected: boolean;
	title: string;
	sizeText?: string;
	subtitle: string;
	onSelect: () => void;
	trailing: ReactNode;
}) {
	return (
		<div
			className={cn(
				"flex items-center justify-between gap-2 px-2.5 py-2 transition-colors",
				selected && "bg-accent-soft/60",
			)}
		>
			<button
				type="button"
				role="radio"
				aria-checked={selected}
				onClick={onSelect}
				className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
			>
				<span
					aria-hidden="true"
					className={cn(
						"flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors",
						selected ? "border-accent bg-accent" : "border-muted/50 bg-transparent",
					)}
				>
					{selected ? <span className="size-1.5 rounded-full bg-white" /> : null}
				</span>
				<span className="flex min-w-0 flex-col">
					<span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
						<span className="truncate">{title}</span>
						{sizeText ? (
							<span className="shrink-0 text-[11px] font-normal tabular-nums text-muted">
								{sizeText}
							</span>
						) : null}
					</span>
					<span className="truncate text-[11px] leading-tight text-muted">
						{subtitle}
					</span>
				</span>
			</button>
			<div className="flex shrink-0 items-center gap-1">{trailing}</div>
		</div>
	);
}

function ModelTierRow({
	model,
	isSelected,
	isDownloadingThis,
	anyDownloading,
	downloadProgress,
	tSettings,
	onSelect,
	onDownload,
	onCancel,
	onDelete,
}: {
	model: WhisperModelStatusEntry;
	isSelected: boolean;
	isDownloadingThis: boolean;
	anyDownloading: boolean;
	downloadProgress: number;
	tSettings: TranslateSettings;
	onSelect: () => void;
	onDownload: () => void;
	onCancel: () => void;
	onDelete: () => void;
}) {
	const fallback = TIER_FALLBACKS[model.tier];
	const tierLabel = tSettings(`captions.modelTiers.${model.tier}.label`, fallback.label);
	let subtitle = tSettings(`captions.modelTiers.${model.tier}.description`, fallback.description);
	if (isDownloadingThis) {
		subtitle = tSettings("captions.downloadingPercent", "Downloading… {{percent}}%", {
			percent: Math.round(downloadProgress),
		});
	} else if (model.exists) {
		subtitle = tSettings("captions.modelTierReady", "Downloaded");
	}

	let trailing: ReactNode;
	if (isDownloadingThis) {
		trailing = (
			<Button
				type="button"
				variant="ghost"
				size="xs"
				onClick={onCancel}
				aria-label={tSettings("captions.cancelDownload", "Cancel download")}
				className="h-6 px-1.5 text-xs text-muted hover:text-foreground"
			>
				<X className="size-3.5" />
				{tSettings("captions.cancel", "Cancel")}
			</Button>
		);
	} else if (model.exists) {
		trailing = (
			<>
				<Check aria-hidden="true" className="size-3.5 text-accent" />
				<Button
					type="button"
					variant="ghost"
					size="xs"
					onClick={onDelete}
					aria-label={tSettings("captions.removeModelTier", "Remove {{model}} model", {
						model: tierLabel,
					})}
					className="size-6 min-w-0 px-0 text-muted hover:text-danger"
				>
					<Trash className="size-3.5" />
				</Button>
			</>
		);
	} else {
		trailing = (
			<Button
				type="button"
				variant="secondary"
				size="xs"
				disabled={anyDownloading}
				onClick={onDownload}
				aria-label={tSettings("captions.downloadModelTier", "Download {{model}} model", {
					model: tierLabel,
				})}
				className="h-6 px-2 text-[11px]"
			>
				<DownloadSimple className="size-3" />
				{tSettings("captions.download", "Download")}
			</Button>
		);
	}

	return (
		<ModelPickerRow
			selected={isSelected}
			title={tierLabel}
			sizeText={formatModelSizeMb(model.sizeBytes)}
			subtitle={subtitle}
			onSelect={onSelect}
			trailing={trailing}
		/>
	);
}

function CaptionPrimaryActions({
	whisperModelPath,
	isDownloadingModel,
	whisperModelDownloadProgress,
	isGeneratingCaptions,
	captionCueCount,
	tSettings,
	onGenerateAutoCaptions,
	onDownloadSelectedModel,
	onClearAutoCaptions,
}: {
	whisperModelPath?: string | null;
	isDownloadingModel: boolean;
	whisperModelDownloadProgress: number;
	isGeneratingCaptions: boolean;
	captionCueCount: number;
	tSettings: TranslateSettings;
	onGenerateAutoCaptions?: () => void;
	onDownloadSelectedModel: () => void;
	onClearAutoCaptions?: () => void;
}) {
	let generateLabel: string;
	if (isGeneratingCaptions) generateLabel = tSettings("captions.generating", "Generating...");
	else if (captionCueCount > 0)
		generateLabel = tSettings("captions.regenerate", "Regenerate captions");
	else generateLabel = tSettings("captions.generate", "Generate captions");

	return (
		<div className="flex flex-col gap-2">
			{whisperModelPath ? (
				<Button
					type="button"
					variant={captionCueCount > 0 ? "secondary" : "default"}
					size="sm"
					onClick={onGenerateAutoCaptions}
					disabled={isGeneratingCaptions}
					className={BUTTON_CLASS}
				>
					{generateLabel}
				</Button>
			) : (
				<Button
					type="button"
					size="sm"
					onClick={onDownloadSelectedModel}
					disabled={isDownloadingModel}
					className={BUTTON_CLASS}
				>
					{isDownloadingModel
						? tSettings(
								"captions.downloadingModel",
								"Downloading speech model… {{percent}}%",
								{ percent: Math.round(whisperModelDownloadProgress) },
							)
						: tSettings("captions.downloadModelAction", "Download speech model")}
				</Button>
			)}
			{captionCueCount > 0 ? (
				<Button
					type="button"
					variant="secondary"
					size="sm"
					onClick={onClearAutoCaptions}
					disabled={isGeneratingCaptions}
					className={BUTTON_CLASS}
				>
					{tSettings("captions.clear", "Clear captions")}
				</Button>
			) : null}
		</div>
	);
}

function resolveActiveManagedTarget(
	whisperModelPath: string | null | undefined,
	whisperModels: readonly WhisperModelStatusEntry[],
	legacySmallModel?: { exists: boolean; path: string } | null,
): WhisperModelDeleteTarget | undefined {
	if (!whisperModelPath) return undefined;
	const catalogMatch = whisperModels.find(
		(entry) => entry.exists && entry.path === whisperModelPath,
	);
	if (catalogMatch) return catalogMatch.id;
	if (legacySmallModel?.exists && legacySmallModel.path === whisperModelPath) {
		return "legacy-small";
	}
	return undefined;
}

/** Making captions: generate (or download a speech model tier), clear, progress and status. */
export function CaptionModelControls({
	whisperModelPath,
	whisperModelDownloadStatus,
	whisperModelDownloadProgress,
	whisperModels,
	legacySmallModel,
	selectedModelId,
	downloadingModelId,
	isGeneratingCaptions,
	captionCueCount,
	onSelectWhisperModel,
	onGenerateAutoCaptions,
	onClearAutoCaptions,
	onDownloadWhisperModel,
	onCancelWhisperModelDownload,
	onDeleteWhisperModel,
}: CaptionModelControlsProps) {
	const tSettings = useScopedT("settings");
	const isDownloadingModel = whisperModelDownloadStatus === "downloading";
	const activeTarget = resolveActiveManagedTarget(
		whisperModelPath,
		whisperModels,
		legacySmallModel,
	);
	const effectiveDownloadingId = downloadingModelId ?? selectedModelId;

	return (
		<>
			<CaptionPrimaryActions
				whisperModelPath={whisperModelPath}
				isDownloadingModel={isDownloadingModel}
				whisperModelDownloadProgress={whisperModelDownloadProgress}
				isGeneratingCaptions={isGeneratingCaptions}
				captionCueCount={captionCueCount}
				tSettings={tSettings}
				onGenerateAutoCaptions={onGenerateAutoCaptions}
				onDownloadSelectedModel={() => onDownloadWhisperModel?.(selectedModelId)}
				onClearAutoCaptions={onClearAutoCaptions}
			/>

			{isGeneratingCaptions ? (
				<ProgressBar
					aria-label={tSettings("captions.generatingStatus", "Generating captions")}
					isIndeterminate
				>
					<ProgressBar.Track>
						<ProgressBar.Fill />
					</ProgressBar.Track>
				</ProgressBar>
			) : null}
			{isDownloadingModel ? (
				<ProgressBar
					aria-label={tSettings(
						"captions.downloadingModelStatus",
						"Downloading speech model",
					)}
					value={whisperModelDownloadProgress}
				>
					<ProgressBar.Track>
						<ProgressBar.Fill />
					</ProgressBar.Track>
				</ProgressBar>
			) : null}

			<div
				role="radiogroup"
				aria-label={tSettings("captions.modelPickerLabel", "Speech model quality")}
				className="divide-y divide-separator overflow-hidden rounded-xl border border-separator bg-surface dark:bg-surface-secondary"
			>
				{whisperModels.map((model) => (
					<ModelTierRow
						key={model.id}
						model={model}
						isSelected={
							whisperModelPath
								? model.exists && model.path === whisperModelPath
								: model.id === selectedModelId
						}
						isDownloadingThis={
							isDownloadingModel && effectiveDownloadingId === model.id
						}
						anyDownloading={isDownloadingModel}
						downloadProgress={whisperModelDownloadProgress}
						tSettings={tSettings}
						onSelect={() => onSelectWhisperModel?.(model.id)}
						onDownload={() => onDownloadWhisperModel?.(model.id)}
						onCancel={() => onCancelWhisperModelDownload?.(model.id)}
						onDelete={() => onDeleteWhisperModel?.(model.id)}
					/>
				))}
				{legacySmallModel?.exists ? (
					<ModelPickerRow
						selected={activeTarget === "legacy-small"}
						title={tSettings("captions.legacySmallLabel", "Legacy Small")}
						subtitle="ggml-small.bin"
						onSelect={() => onSelectWhisperModel?.("legacy-small")}
						trailing={
							<Button
								type="button"
								variant="ghost"
								size="xs"
								onClick={() => onDeleteWhisperModel?.("legacy-small")}
								aria-label={tSettings(
									"captions.removeLegacyModel",
									"Remove legacy speech model",
								)}
								className="size-6 min-w-0 px-0 text-muted hover:text-danger"
							>
								<Trash className="size-3.5" />
							</Button>
						}
					/>
				) : null}
			</div>

			<output className={cn(HINT_CLASS, "-mt-1 block")}>
				{captionModelStatusText(
					tSettings,
					whisperModelPath,
					whisperModelDownloadStatus,
					captionCueCount,
				)}
				{whisperModelPath ? (
					<>
						{" "}
						<span className="whitespace-nowrap">
							{activeTarget === undefined
								? tSettings(
										"captions.customModelActive",
										"Custom model: {{file}}",
										{
											file: getFileBaseName(whisperModelPath),
										},
									)
								: tSettings("captions.modelReady", "Speech model downloaded")}
							{" · "}
							<Button
								type="button"
								variant="link"
								onClick={() => onDeleteWhisperModel?.(activeTarget)}
								aria-label={tSettings(
									"captions.removeModel",
									"Remove speech model",
								)}
								className="h-auto min-h-0 min-w-0 px-0 text-xs font-normal text-accent no-underline hover:underline"
							>
								{tSettings("captions.remove", "Remove")}
							</Button>
						</span>
					</>
				) : null}
			</output>
		</>
	);
}

/** Fine-tune: transcribe with a Whisper model file the user already has. */
export function CaptionCustomModelFineTune({
	onPickWhisperModel,
}: {
	onPickWhisperModel?: () => void;
}) {
	const tSettings = useScopedT("settings");
	return (
		<FineTune id="captions.model" label={tSettings("fineTune.speechModel", "Speech model")}>
			<p className={HINT_CLASS}>
				{tSettings(
					"captions.customModelDescription",
					"Use a Whisper model file you already have instead of the downloaded one.",
				)}
			</p>
			<Button
				type="button"
				variant="secondary"
				size="sm"
				onClick={onPickWhisperModel}
				className={BUTTON_CLASS}
			>
				{tSettings("captions.useCustomModelFile", "Choose model file…")}
			</Button>
		</FineTune>
	);
}
