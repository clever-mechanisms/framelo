import {
	type Dispatch,
	type SetStateAction,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "@/components/ui/toast";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import type { Translator } from "@/contexts/I18nContext";
import { loadAppSetting, saveAppSetting } from "@/lib/appSettings";
import { resolveVideoUrl } from "@/lib/project/projectPersistence";
import {
	type CaptionEditTarget,
	updateCaptionCuesForEditedTarget,
} from "@/lib/scene/captions/captionEditing";
import type { AutoCaptionSettings } from "@/lib/scene/model/captions";
import type {
	WhisperModelDeleteTarget,
	WhisperModelId,
	WhisperModelStatusEntry,
	WhisperModelsStatusResult,
} from "../../../../shared/ipc/types";
import { getErrorMessage } from "../videoEditorUtils";
import { resolveAutoCaptionSourcePath } from "./autoCaptionSource";
import {
	DEFAULT_WHISPER_MODEL_ID as DEFAULT_MODEL_ID,
	FALLBACK_WHISPER_MODELS as FALLBACK_MODELS,
	markModelStatus,
	resolveAfterDelete,
	resolveWhisperModelsStatusUpdate,
	shouldAdoptCompletedWhisperModel,
	suggestedSubtitleName,
} from "./whisperModelHelpers";

type DownloadStatus = "idle" | "downloading" | "downloaded" | "error";

const CUSTOM_VOCABULARY_KEY = "framelo.captions.customVocabulary";

function loadCustomVocabulary(): string {
	const saved = loadAppSetting<unknown>(CUSTOM_VOCABULARY_KEY);
	return typeof saved === "string" ? saved : "";
}

interface WhisperModelState {
	whisperExecutablePath: string | null;
	setWhisperExecutablePath: Dispatch<SetStateAction<string | null>>;
	whisperModelPath: string | null;
	setWhisperModelPath: Dispatch<SetStateAction<string | null>>;
	downloadedWhisperModelPath: string | null;
	setDownloadedWhisperModelPath: Dispatch<SetStateAction<string | null>>;
	whisperModelDownloadStatus: DownloadStatus;
	setWhisperModelDownloadStatus: Dispatch<SetStateAction<DownloadStatus>>;
	setWhisperModelDownloadProgress: Dispatch<SetStateAction<number>>;
}

interface UseAutoCaptionControllerParams extends WhisperModelState {
	t: Translator;
	videoPath: string | null;
	setVideoPath: Dispatch<SetStateAction<string | null>>;
	videoSourcePath: string | null;
	setVideoSourcePath: Dispatch<SetStateAction<string | null>>;
	webcamSourcePath: string | null;
	isGeneratingCaptions: boolean;
	setIsGeneratingCaptions: Dispatch<SetStateAction<boolean>>;
	autoCaptionSettings: AutoCaptionSettings;
	update: UpdateEditTimeline;
	syncActiveVideoSource: (sourcePath: string, webcamPath?: string | null) => Promise<void>;
}

async function findRecordingSourcePath(): Promise<string | null> {
	const sessionResult = await window.electronAPI.getCurrentRecordingSession();
	const currentVideoResult = await window.electronAPI.getCurrentVideoPath();
	return resolveAutoCaptionSourcePath({
		recordingSessionVideoPath:
			(sessionResult?.success ? sessionResult.session?.videoPath : null) || null,
		currentVideoPath: currentVideoResult.success ? (currentVideoResult.path ?? null) : null,
	});
}

export function useAutoCaptionController(params: UseAutoCaptionControllerParams) {
	const {
		t,
		videoPath,
		setVideoPath,
		videoSourcePath,
		setVideoSourcePath,
		webcamSourcePath,
		whisperExecutablePath,
		whisperModelPath,
		setWhisperModelPath,
		downloadedWhisperModelPath,
		setDownloadedWhisperModelPath,
		whisperModelDownloadStatus,
		setWhisperModelDownloadStatus,
		setWhisperModelDownloadProgress,
		isGeneratingCaptions,
		setIsGeneratingCaptions,
		autoCaptionSettings,
		update,
		syncActiveVideoSource,
	} = params;

	const captionGenerationInFlightRef = useRef(false);
	const activeSourceRef = useRef({ videoSourcePath, videoPath });
	activeSourceRef.current = { videoSourcePath, videoPath };

	const [whisperModels, setWhisperModels] = useState<WhisperModelStatusEntry[]>(() => [
		...FALLBACK_MODELS,
	]);
	const [legacySmallModel, setLegacySmallModel] = useState<{
		exists: boolean;
		path: string;
	} | null>(null);
	const [selectedModelId, setSelectedModelId] = useState<WhisperModelId>(DEFAULT_MODEL_ID);
	const [downloadingModelId, setDownloadingModelId] = useState<WhisperModelId | null>(null);
	const modelStateRef = useRef({
		whisperModels,
		legacySmallModel,
		selectedModelId,
		selectedTarget: selectedModelId as WhisperModelDeleteTarget | "custom",
		whisperModelPath,
		downloadingModelId,
	});
	Object.assign(modelStateRef.current, {
		whisperModels,
		legacySmallModel,
		selectedModelId,
		whisperModelPath,
		downloadingModelId,
	});
	const [customVocabulary, setCustomVocabularyState] = useState<string>(loadCustomVocabulary);

	const setCustomVocabulary = useCallback((value: string) => {
		setCustomVocabularyState(value);
		saveAppSetting(CUSTOM_VOCABULARY_KEY, value);
	}, []);

	const updateWhisperModelPath = useCallback(
		(next: SetStateAction<string | null>) => {
			if (typeof next !== "function") {
				modelStateRef.current.whisperModelPath = next;
				setWhisperModelPath(next);
				return;
			}
			setWhisperModelPath((cur) => {
				const resolved = next(cur);
				modelStateRef.current.whisperModelPath = resolved;
				return resolved;
			});
		},
		[setWhisperModelPath],
	);

	const selectModelId = useCallback((id: WhisperModelId) => {
		modelStateRef.current.selectedModelId = id;
		modelStateRef.current.selectedTarget = id;
		setSelectedModelId(id);
	}, []);

	const setDownloading = useCallback((id: WhisperModelId | null) => {
		modelStateRef.current.downloadingModelId = id;
		setDownloadingModelId(id);
	}, []);

	const markModel = useCallback((id: WhisperModelId, exists: boolean, path?: string) => {
		setWhisperModels((cur) => {
			const next = markModelStatus(cur, id, exists, path);
			modelStateRef.current.whisperModels = next;
			return next;
		});
	}, []);

	const completeWhisperModelDownload = useCallback(
		(modelId: WhisperModelId, completedPath: string) => {
			const shouldAdopt = shouldAdoptCompletedWhisperModel(modelId, modelStateRef.current);
			setDownloadedWhisperModelPath(completedPath);
			markModel(modelId, true, completedPath);
			if (!shouldAdopt) return;
			selectModelId(modelId);
			updateWhisperModelPath(completedPath);
		},
		[markModel, selectModelId, setDownloadedWhisperModelPath, updateWhisperModelPath],
	);

	const applyModelsStatus = useCallback(
		(result: WhisperModelsStatusResult) => {
			if (!result.success) return;
			const next = resolveWhisperModelsStatusUpdate(result);
			modelStateRef.current.whisperModels = next.models;
			modelStateRef.current.legacySmallModel = next.legacySmallModel;
			setWhisperModels(next.models);
			setLegacySmallModel(next.legacySmallModel);
			setDownloadedWhisperModelPath(next.downloadedPath);
			updateWhisperModelPath(next.resolvePath);
			if (next.activeModelId) selectModelId(next.activeModelId);
			setWhisperModelDownloadStatus(next.downloadedPath ? "downloaded" : "idle");
			setWhisperModelDownloadProgress(next.downloadedPath ? 100 : 0);
		},
		[
			selectModelId,
			setDownloadedWhisperModelPath,
			setWhisperModelDownloadProgress,
			setWhisperModelDownloadStatus,
			updateWhisperModelPath,
		],
	);

	const refreshModelsStatus = useCallback(async () => {
		applyModelsStatus(await window.electronAPI.getWhisperSmallModelStatus());
	}, [applyModelsStatus]);

	useEffect(() => {
		const unsubscribe = window.electronAPI.onWhisperSmallModelDownloadProgress((state) => {
			const modelId =
				state.modelId ?? modelStateRef.current.downloadingModelId ?? DEFAULT_MODEL_ID;
			setWhisperModelDownloadStatus(state.status);
			setWhisperModelDownloadProgress(state.progress);
			if (state.status === "downloading") {
				setDownloading(modelId);
			} else if (state.status === "downloaded") {
				setDownloading(null);
				if (state.path) completeWhisperModelDownload(modelId, state.path);
			} else if (state.status === "idle") {
				setDownloading(null);
				setDownloadedWhisperModelPath(null);
				markModel(modelId, false);
			} else if (state.status === "error") {
				setDownloading(null);
				if (state.error) toast.error(state.error);
			}
		});
		void refreshModelsStatus();
		return () => unsubscribe?.();
	}, [
		completeWhisperModelDownload,
		markModel,
		refreshModelsStatus,
		setDownloadedWhisperModelPath,
		setDownloading,
		setWhisperModelDownloadProgress,
		setWhisperModelDownloadStatus,
	]);

	const handleSelectWhisperModel = useCallback(
		(target: WhisperModelDeleteTarget) => {
			if (target === "legacy-small") {
				if (legacySmallModel?.exists) {
					modelStateRef.current.selectedTarget = "legacy-small";
					updateWhisperModelPath(legacySmallModel.path);
				}
				return;
			}
			selectModelId(target);
			const model = whisperModels.find((entry) => entry.id === target);
			if (model?.exists && model.path) updateWhisperModelPath(model.path);
		},
		[legacySmallModel, selectModelId, updateWhisperModelPath, whisperModels],
	);

	const handleDownloadWhisperModel = useCallback(
		async (modelId: WhisperModelId = selectedModelId) => {
			if (whisperModelDownloadStatus === "downloading") return;
			selectModelId(modelId);
			setDownloading(modelId);
			setWhisperModelDownloadStatus("downloading");
			setWhisperModelDownloadProgress(0);
			const result = await window.electronAPI.downloadWhisperSmallModel(modelId);
			setDownloading(null);
			if (result.canceled) {
				await refreshModelsStatus();
				return;
			}
			if (!result.success) {
				setWhisperModelDownloadStatus("error");
				toast.error(
					result.error ||
						t("settings.captions.downloadFailed", "Failed to download speech model"),
				);
				return;
			}
			if (result.path) completeWhisperModelDownload(modelId, result.path);
		},
		[
			completeWhisperModelDownload,
			refreshModelsStatus,
			selectModelId,
			selectedModelId,
			setDownloading,
			setWhisperModelDownloadProgress,
			setWhisperModelDownloadStatus,
			t,
			whisperModelDownloadStatus,
		],
	);

	const handleCancelWhisperModelDownload = useCallback(
		async (modelId?: WhisperModelId) => {
			await window.electronAPI.cancelWhisperModelDownload?.(
				modelId ?? downloadingModelId ?? undefined,
			);
		},
		[downloadingModelId],
	);

	const handlePickWhisperModel = useCallback(async () => {
		const result = await window.electronAPI.openWhisperModelPicker();
		if (!result.success || !result.path) return;
		modelStateRef.current.selectedTarget = "custom";
		updateWhisperModelPath(result.path);
		toast.success("Whisper model selected");
	}, [updateWhisperModelPath]);

	/** Without a target (a model file of the user's own) it only stops using that file. */
	const handleDeleteWhisperModel = useCallback(
		async (target?: WhisperModelDeleteTarget) => {
			if (!target) {
				updateWhisperModelPath(downloadedWhisperModelPath);
				return;
			}
			const result = await window.electronAPI.deleteWhisperSmallModel(target);
			if (!result.success) {
				toast.error(result.error || "Failed to delete Whisper model");
				return;
			}
			const { deletedPath, fallbackPath } = resolveAfterDelete(
				whisperModels,
				legacySmallModel,
				target,
			);
			if (target === "legacy-small") {
				modelStateRef.current.legacySmallModel = null;
				setLegacySmallModel(null);
			} else {
				markModel(target, false);
			}

			updateWhisperModelPath((cur) =>
				cur === deletedPath || cur === downloadedWhisperModelPath ? fallbackPath : cur,
			);
			setDownloadedWhisperModelPath(fallbackPath);
			if (!modelStateRef.current.downloadingModelId) {
				setWhisperModelDownloadStatus(fallbackPath ? "downloaded" : "idle");
				setWhisperModelDownloadProgress(fallbackPath ? 100 : 0);
			}
			toast.success(t("settings.captions.modelDeleted", "Speech model removed"));
		},
		[
			downloadedWhisperModelPath,
			legacySmallModel,
			markModel,
			setDownloadedWhisperModelPath,
			setWhisperModelDownloadProgress,
			setWhisperModelDownloadStatus,
			t,
			updateWhisperModelPath,
			whisperModels,
		],
	);

	const handleGenerateAutoCaptions = useCallback(async () => {
		if (captionGenerationInFlightRef.current || isGeneratingCaptions) return;
		captionGenerationInFlightRef.current = true;
		setIsGeneratingCaptions(true);
		try {
			if (!whisperModelPath) {
				toast.error("Select a Whisper model or download a speech model first");
				return;
			}
			const sourcePath =
				resolveAutoCaptionSourcePath({ videoSourcePath, videoPath }) ||
				(await findRecordingSourcePath());
			if (!sourcePath) {
				toast.error("No source video is loaded");
				return;
			}
			if (sourcePath !== videoSourcePath) {
				await syncActiveVideoSource(sourcePath, webcamSourcePath);
				setVideoSourcePath(sourcePath);
				setVideoPath(await resolveVideoUrl(sourcePath));
			}
			const prompt = customVocabulary.trim() || undefined;
			const result = await window.electronAPI.generateAutoCaptions({
				videoPath: sourcePath,
				whisperExecutablePath: whisperExecutablePath ?? undefined,
				whisperModelPath,
				language: autoCaptionSettings.language,
				...(prompt ? { prompt } : {}),
			});
			if (resolveAutoCaptionSourcePath(activeSourceRef.current) !== sourcePath) {
				toast.info("Recording changed; generated captions were not applied.");
				return;
			}
			if (!result.success || !result.cues) {
				const errorMessage = result.error ? getErrorMessage(result.error) : result.message;
				toast.error(errorMessage || "Failed to generate captions");
				return;
			}
			update("autoCaptions", result.cues);
			if (result.cues.length > 0) {
				update("autoCaptionSettings", (cur) => ({ ...cur, enabled: true }));
			}
			toast.success(result.message || `Generated ${result.cues.length} captions`);
		} catch (error) {
			toast.error(getErrorMessage(error));
		} finally {
			captionGenerationInFlightRef.current = false;
			setIsGeneratingCaptions(false);
		}
	}, [
		autoCaptionSettings.language,
		customVocabulary,
		isGeneratingCaptions,
		update,
		setIsGeneratingCaptions,
		setVideoPath,
		setVideoSourcePath,
		syncActiveVideoSource,
		videoPath,
		videoSourcePath,
		webcamSourcePath,
		whisperExecutablePath,
		whisperModelPath,
	]);

	const handleImportCaptionsFile = useCallback(async () => {
		const result = await window.electronAPI.importCaptionsFile?.();
		if (!result || result.canceled) return;
		if (!result.success || !result.cues?.length) {
			toast.error(
				result.error ||
					t(
						"settings.captions.importFailed",
						"Could not import subtitles from that file.",
					),
			);
			return;
		}
		update("autoCaptions", result.cues);
		update("autoCaptionSettings", (cur) => ({ ...cur, enabled: true }));
		toast.success(
			t("settings.captions.importSuccess", "Imported {{count}} captions", {
				count: result.cues.length,
			}),
		);
	}, [t, update]);

	const handleExportCaptionsFile = useCallback(
		async (
			cues: Array<{ startMs: number; endMs: number; text: string }>,
			format: "srt" | "vtt" = "srt",
		) => {
			if (!window.electronAPI.exportCaptionsFile) return;
			if (cues.length === 0) {
				toast.error(t("settings.captions.exportEmpty", "There are no captions to export."));
				return;
			}
			const result = await window.electronAPI.exportCaptionsFile({
				cues,
				format,
				suggestedName: suggestedSubtitleName(videoSourcePath ?? videoPath),
			});
			if (result.canceled) return;
			if (!result.success) {
				toast.error(
					result.error ||
						t("settings.captions.exportFailed", "Could not export subtitles."),
				);
				return;
			}
			toast.success(t("settings.captions.exportSuccess", "Subtitles exported"));
		},
		[t, videoPath, videoSourcePath],
	);

	const handleSaveAutoCaptionEdit = useCallback(
		(target: CaptionEditTarget, text: string) => {
			update("autoCaptions", (captions) =>
				updateCaptionCuesForEditedTarget(captions, target, text),
			);
			toast.success(t("settings.captions.editSaved", "Caption updated"));
		},
		[update, t],
	);

	return useMemo(
		() => ({
			whisperModels,
			legacySmallModel,
			selectedModelId,
			downloadingModelId,
			customVocabulary,
			setCustomVocabulary,
			handleSelectWhisperModel,
			handleDownloadWhisperModel,
			handleCancelWhisperModelDownload,
			handlePickWhisperModel,
			handleDeleteWhisperModel,
			handleGenerateAutoCaptions,
			handleImportCaptionsFile,
			handleExportCaptionsFile,
			handleSaveAutoCaptionEdit,
		}),
		[
			whisperModels,
			legacySmallModel,
			selectedModelId,
			downloadingModelId,
			customVocabulary,
			setCustomVocabulary,
			handleSelectWhisperModel,
			handleDownloadWhisperModel,
			handleCancelWhisperModelDownload,
			handlePickWhisperModel,
			handleDeleteWhisperModel,
			handleGenerateAutoCaptions,
			handleImportCaptionsFile,
			handleExportCaptionsFile,
			handleSaveAutoCaptionEdit,
		],
	);
}
