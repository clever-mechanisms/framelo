import { useId, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { DownloadSimple, UploadSimple } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { AutoCaptionSettings } from "@/lib/scene/model/captions";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { cn } from "@/lib/utils";
import { projectExportableCaptionCues } from "../captions/whisperModelHelpers";
import { useEditingController, useProjectController } from "../controllers/editorControllers";
import {
	FIELD_32_CLASS,
	FieldRow,
	InspectorGroup,
	InspectorStack,
	ShowSwitchHeaderActions,
	switchedOffGroupClass,
} from "../controls/primitives";
import { ToggleRow } from "../controls/ToggleRow";
import { useEditorSession, useEditorTimeline } from "../state/editorStore";
import { CaptionCustomModelFineTune, CaptionModelControls } from "./CaptionModelControls";
import { CaptionBoxGroup, CaptionTextGroup } from "./CaptionStyleGroups";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { runFromClick } from "./inspectorStore";
import { getInspectorTabLabel } from "./inspectorTabs";
import { TranscriptSection } from "./TranscriptSection";

/**
 * Languages the speech model can transcribe (all 18 app locales plus major Whisper languages).
 * Names come from `Intl.DisplayNames` in the app's language, with English fallbacks.
 */
const CAPTION_LANGUAGE_OPTIONS = [
	{ value: "en", label: "English" },
	{ value: "es", label: "Spanish" },
	{ value: "fr", label: "French" },
	{ value: "de", label: "German" },
	{ value: "it", label: "Italian" },
	{ value: "pt", label: "Portuguese" },
	{ value: "nl", label: "Dutch" },
	{ value: "pl", label: "Polish" },
	{ value: "ru", label: "Russian" },
	{ value: "uk", label: "Ukrainian" },
	{ value: "cs", label: "Czech" },
	{ value: "hu", label: "Hungarian" },
	{ value: "sv", label: "Swedish" },
	{ value: "tr", label: "Turkish" },
	{ value: "zh", label: "Chinese" },
	{ value: "ja", label: "Japanese" },
	{ value: "ko", label: "Korean" },
	{ value: "ar", label: "Arabic" },
	{ value: "hi", label: "Hindi" },
	{ value: "da", label: "Danish" },
	{ value: "fi", label: "Finnish" },
	{ value: "no", label: "Norwegian" },
	{ value: "el", label: "Greek" },
	{ value: "he", label: "Hebrew" },
	{ value: "id", label: "Indonesian" },
	{ value: "ms", label: "Malay" },
	{ value: "ro", label: "Romanian" },
	{ value: "sk", label: "Slovak" },
	{ value: "bg", label: "Bulgarian" },
	{ value: "hr", label: "Croatian" },
	{ value: "vi", label: "Vietnamese" },
	{ value: "th", label: "Thai" },
	{ value: "ca", label: "Catalan" },
	{ value: "fa", label: "Persian" },
	{ value: "sr", label: "Serbian" },
] as const;

function useCaptionLanguageOptions(locale: string) {
	return useMemo(() => {
		let names: Intl.DisplayNames | null = null;
		try {
			names = new Intl.DisplayNames([locale], { type: "language" });
		} catch {
			names = null;
		}
		return CAPTION_LANGUAGE_OPTIONS.map((option) => {
			let name: string | undefined;
			try {
				name = names?.of(option.value);
			} catch {
				name = undefined;
			}
			return {
				value: option.value,
				label: name
					? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1)
					: option.label,
			};
		}).sort((left, right) => left.label.localeCompare(right.label, locale));
	}, [locale]);
}

/** Captions tab: making captions from speech, and how they look. */
export function CaptionsTab() {
	const { edit, update } = useEditorTimeline();
	const { autoCaptions, autoCaptionSettings, clipRegions } = edit;
	const {
		whisperModelPath,
		whisperModelDownloadStatus,
		whisperModelDownloadProgress,
		isGeneratingCaptions,
	} = useEditorSession();
	const { autoCaption } = useProjectController();
	const { captionCommands } = useEditingController();
	const onAutoCaptionSettingsChange = (settings: AutoCaptionSettings) =>
		update("autoCaptionSettings", settings);
	const tSettings = useScopedT("settings");
	const { t, locale } = useI18n();
	const vocabularyLabelId = useId();
	const languageOptions = useCaptionLanguageOptions(locale);
	const captionCueCount = autoCaptions.length;
	const projectedCaptionCues = useMemo(
		() => projectExportableCaptionCues(autoCaptions, clipRegions),
		[autoCaptions, clipRegions],
	);
	const updateAutoCaptionSettings = (partial: Partial<AutoCaptionSettings>) => {
		onAutoCaptionSettingsChange({ ...autoCaptionSettings, ...partial });
	};
	const showLabel = tSettings("captions.show", "Show captions");
	const languageLabel = tSettings("captions.language", "Language");
	const vocabularyLabel = tSettings("captions.customVocabulary", "Custom vocabulary");
	// Making captions stays at full strength (they can be made while hidden); every group
	// that styles them dims as a whole while they are off.
	const dimmed = switchedOffGroupClass(!autoCaptionSettings.enabled);

	return (
		<InspectorPanel
			tab="captions"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "captions")}
					actions={
						<ShowSwitchHeaderActions
							resetLabel={t("common.actions.reset", "Reset")}
							onReset={() =>
								onAutoCaptionSettingsChange({
									...DEFAULT_AUTO_CAPTION_SETTINGS,
									enabled: autoCaptionSettings.enabled,
									language: autoCaptionSettings.language,
								})
							}
							showLabel={tSettings("inspector.showSwitch", "Show")}
							showAriaLabel={showLabel}
							checked={autoCaptionSettings.enabled}
							onCheckedChange={(enabled) => updateAutoCaptionSettings({ enabled })}
						/>
					}
				/>
			}
		>
			<InspectorStack>
				<InspectorGroup>
					<FieldRow label={languageLabel}>
						<Select
							aria-label={languageLabel}
							value={autoCaptionSettings.language || "auto"}
							onValueChange={(value) =>
								updateAutoCaptionSettings({ language: value })
							}
							className="w-full"
						>
							<SelectTrigger className={cn("w-full", FIELD_32_CLASS)}>
								<SelectValue className="min-w-0 truncate" />
							</SelectTrigger>
							<SelectContent className="max-h-72 overflow-y-auto">
								<SelectItem value="auto">
									{tSettings("captions.languageAuto", "Detect automatically")}
								</SelectItem>
								{languageOptions.map((option) => (
									<SelectItem key={option.value} value={option.value}>
										{option.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</FieldRow>

					<FieldRow label={vocabularyLabel} labelId={vocabularyLabelId}>
						<Input
							aria-labelledby={vocabularyLabelId}
							value={autoCaption.customVocabulary}
							maxLength={500}
							onChange={(event) =>
								autoCaption.setCustomVocabulary(event.target.value)
							}
							className={cn("w-full min-w-0", FIELD_32_CLASS)}
							placeholder={tSettings(
								"captions.customVocabularyPlaceholder",
								"Names, acronyms, terms…",
							)}
						/>
					</FieldRow>

					<CaptionModelControls
						whisperModelPath={whisperModelPath}
						whisperModelDownloadStatus={whisperModelDownloadStatus}
						whisperModelDownloadProgress={whisperModelDownloadProgress}
						whisperModels={autoCaption.whisperModels}
						legacySmallModel={autoCaption.legacySmallModel}
						selectedModelId={autoCaption.selectedModelId}
						downloadingModelId={autoCaption.downloadingModelId}
						isGeneratingCaptions={isGeneratingCaptions}
						captionCueCount={captionCueCount}
						onSelectWhisperModel={autoCaption.handleSelectWhisperModel}
						onGenerateAutoCaptions={runFromClick(
							autoCaption.handleGenerateAutoCaptions,
						)}
						onClearAutoCaptions={captionCommands.handleClearAutoCaptions}
						onDownloadWhisperModel={(modelId) => {
							void autoCaption.handleDownloadWhisperModel(modelId);
						}}
						onCancelWhisperModelDownload={(modelId) => {
							void autoCaption.handleCancelWhisperModelDownload(modelId);
						}}
						onDeleteWhisperModel={(target) => {
							void autoCaption.handleDeleteWhisperModel(target);
						}}
					/>

					<div className="grid grid-cols-2 gap-2">
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={runFromClick(autoCaption.handleImportCaptionsFile)}
							disabled={isGeneratingCaptions}
							className="w-full min-w-0"
						>
							<UploadSimple className="size-3.5 shrink-0" />
							<span className="truncate">
								{tSettings("captions.importSubtitles", "Import .srt/.vtt")}
							</span>
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								void autoCaption.handleExportCaptionsFile(projectedCaptionCues);
							}}
							disabled={projectedCaptionCues.length === 0 || isGeneratingCaptions}
							className="w-full min-w-0"
						>
							<DownloadSimple className="size-3.5 shrink-0" />
							<span className="truncate">
								{tSettings("captions.exportSubtitles", "Export subtitles")}
							</span>
						</Button>
					</div>

					{/* Hover-to-add only works on the captions track, which shows once captions are on. */}
					<ToggleRow
						label={tSettings("captions.timelineQuickAdd", "Hover to add on timeline")}
						description={tSettings(
							"captions.timelineQuickAddDescription",
							"Point at the captions track and click to add a caption by hand.",
						)}
						checked={autoCaptionSettings.timelineQuickAdd}
						onCheckedChange={(timelineQuickAdd) =>
							updateAutoCaptionSettings({ timelineQuickAdd })
						}
					/>

					<CaptionCustomModelFineTune
						onPickWhisperModel={runFromClick(autoCaption.handlePickWhisperModel)}
					/>
				</InspectorGroup>

				{/* Hidden unless the captions carry word timing. */}
				<TranscriptSection
					autoCaptions={autoCaptions}
					clipRegions={clipRegions}
					onDeleteWords={captionCommands.handleTranscriptDeleteWords}
					onSeekWord={captionCommands.handleTranscriptSeekWord}
				/>

				<CaptionTextGroup
					className={dimmed}
					settings={autoCaptionSettings}
					update={updateAutoCaptionSettings}
				/>
				<CaptionBoxGroup
					className={dimmed}
					settings={autoCaptionSettings}
					update={updateAutoCaptionSettings}
				/>
			</InspectorStack>
		</InspectorPanel>
	);
}
