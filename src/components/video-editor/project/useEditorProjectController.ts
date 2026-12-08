import { useMemo } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { useAutoCaptionController } from "../captions/useAutoCaptionController";
import { useEditorHistory } from "../hooks/useEditorHistory";
import { useFreshRecordingAutoCaptions } from "../hooks/useFreshRecordingAutoCaptions";
import {
	useEditorAppearance,
	useEditorPreview,
	useEditorProject,
	useEditorRefs,
	useEditorSession,
	useEditorTimeline,
} from "../state/editorStore";
import type { EditorLaunch } from "./editorLaunch";
import { hasUnsavedProjectChanges } from "./projectDirtyState";
import { useEditorPreferencesPersistence } from "./useEditorPreferencesPersistence";
import { useInitialEditorSource } from "./useInitialEditorSource";
import type { ProjectLibrary } from "./useProjectLibraryController";
import { useProjectLifecycle } from "./useProjectLifecycle";
import { useProjectOpenActions } from "./useProjectOpenActions";
import { useProjectSaveActions } from "./useProjectSaveActions";
import { useProjectSnapshotModel } from "./useProjectSnapshotModel";

/** Generating, editing and the whisper model of the auto captions, over the editor store. */
function useAutoCaptions(
	syncActiveVideoSource: (sourcePath: string, webcamPath?: string | null) => Promise<void>,
) {
	const { t } = useI18n();
	const { videoPath, setVideoPath, videoSourcePath, setVideoSourcePath, loading } =
		useEditorProject();
	const { isPreviewReady } = useEditorPreview();
	const { freshCaptions } = useEditorRefs();
	const webcamSourcePath = useEditorAppearance().settings.webcam.sourcePath ?? null;
	const { autoCaptionSettings, autoCaptions } = useEditorTimeline().edit;
	const { update } = useEditorTimeline();
	const session = useEditorSession();
	const controller = useAutoCaptionController({
		t,
		videoPath,
		setVideoPath,
		videoSourcePath,
		setVideoSourcePath,
		webcamSourcePath,
		whisperExecutablePath: session.whisperExecutablePath,
		setWhisperExecutablePath: session.setWhisperExecutablePath,
		whisperModelPath: session.whisperModelPath,
		setWhisperModelPath: session.setWhisperModelPath,
		downloadedWhisperModelPath: session.downloadedWhisperModelPath,
		setDownloadedWhisperModelPath: session.setDownloadedWhisperModelPath,
		whisperModelDownloadStatus: session.whisperModelDownloadStatus,
		setWhisperModelDownloadStatus: session.setWhisperModelDownloadStatus,
		setWhisperModelDownloadProgress: session.setWhisperModelDownloadProgress,
		isGeneratingCaptions: session.isGeneratingCaptions,
		setIsGeneratingCaptions: session.setIsGeneratingCaptions,
		autoCaptionSettings,
		update,
		syncActiveVideoSource,
	});
	useFreshRecordingAutoCaptions({
		videoPath,
		loading,
		isPreviewReady,
		autoCaptionsCount: autoCaptions.length,
		isGeneratingCaptions: session.isGeneratingCaptions,
		whisperModelPath: session.whisperModelPath,
		whisperModelDownloadStatus: session.whisperModelDownloadStatus,
		freshCaptions,
		handleGenerateAutoCaptions: controller.handleGenerateAutoCaptions,
	});
	return controller;
}

/**
 * The project lifecycle over the editor store: load, save, open, undo and auto captions. Each
 * part reads the store itself; one object until one of its parts changes.
 */
export function useEditorProjectController(
	launch: EditorLaunch,
	/** The library refresh and the thumbnail capture saves use. */
	library: ProjectLibrary,
	/** Applies the default look (if one is set) to a new recording. */
	applyDefaultLookForNewRecording?: () => void,
) {
	const project = useEditorProject();
	const { projectNameInputRef, projectBrowser, remountPreview } = useEditorRefs();
	const { refreshProjectLibrary, captureProjectThumbnail } = library;
	const snapshot = useProjectSnapshotModel();
	const history = useEditorHistory();
	const lifecycle = useProjectLifecycle({
		currentSourcePath: snapshot.currentSourcePath,
		currentPersistedEditorState: snapshot.currentPersistedEditorState,
		refreshProjectLibrary,
	});
	const hasUnsavedChanges = useMemo(
		() => hasUnsavedProjectChanges(lifecycle.currentProjectSnapshot, project.lastSavedSnapshot),
		[lifecycle.currentProjectSnapshot, project.lastSavedSnapshot],
	);

	useInitialEditorSource({
		benchExportSource: launch.benchExport?.source ?? null,
		devConfig: launch.devConfig,
		applyLoadedProject: lifecycle.applyLoadedProject,
		applyDefaultLookForNewRecording,
	});
	useEditorPreferencesPersistence();
	const autoCaption = useAutoCaptions(lifecycle.syncActiveVideoSource);
	const saveActions = useProjectSaveActions({
		project,
		currentSourcePath: snapshot.currentSourcePath,
		currentProjectSnapshot: lifecycle.currentProjectSnapshot,
		currentPersistedEditorState: snapshot.currentPersistedEditorState,
		projectDisplayName: snapshot.projectDisplayName,
		hasUnsavedChanges,
		projectNameInputRef,
		openProjectSaveDialog: lifecycle.openProjectSaveDialog,
		captureProjectThumbnail,
		refreshProjectLibrary,
		remountPreview,
		projectBrowser,
	});
	const openActions = useProjectOpenActions({
		hasUnsavedChanges,
		applyLoadedProject: lifecycle.applyLoadedProject,
		saveProject: saveActions.saveProject,
		refreshProjectLibrary,
		handleSaveProject: saveActions.handleSaveProject,
		handleSaveProjectAs: saveActions.handleSaveProjectAs,
	});

	return useMemo(
		() => ({
			snapshot,
			history,
			lifecycle,
			autoCaption,
			saveActions,
			openActions,
			hasUnsavedChanges,
		}),
		[snapshot, history, lifecycle, autoCaption, saveActions, openActions, hasUnsavedChanges],
	);
}

/** The project actions as the editor root hands them to the shell. */
export type ProjectController = ReturnType<typeof useEditorProjectController>;
