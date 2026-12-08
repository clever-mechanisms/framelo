/**
 * `window.electronAPI`, the surface the preload exposes to the renderer. Most methods
 * are a plain call on one contract channel, so their types come from the contract.
 */
import type {
	EventArgs,
	EventChannel,
	InvokeArgs,
	InvokeChannel,
	InvokeResult,
	SendArgs,
	SendChannel,
} from "./contract";
import type { NativeVideoExportFinishOptions, NativeVideoExportWriteResult } from "./types";

type Invoke<K extends InvokeChannel> = (...args: InvokeArgs<K>) => Promise<InvokeResult<K>>;
type Send<K extends SendChannel> = (...args: SendArgs<K>) => void;
type Subscribe<K extends EventChannel> = (callback: (...args: EventArgs<K>) => void) => () => void;

export interface ElectronAPI {
	getAppShellPreferences: Invoke<"get-app-shell-preferences">;
	setAppShellPreferences: Invoke<"set-app-shell-preferences">;
	getLastCaptureArea: Invoke<"get-last-capture-area">;
	selectLastCaptureArea: Invoke<"select-last-capture-area">;
	onLastCaptureAreaChanged: Subscribe<"last-capture-area-changed">;
	onTrayRecorderCommand: Subscribe<"tray-recorder-command">;
	startAfterRecordingCardDrag: Send<"after-recording-card:start-drag">;
	setAfterRecordingCardCollapsed: Invoke<"after-recording-card:set-collapsed">;
	onAfterRecordingCardGifProgress: Subscribe<"after-recording-card-gif-progress">;
	// HUD overlay
	hudOverlaySetIgnoreMouse: Send<"hud-overlay-set-ignore-mouse">;
	hudOverlaySetSourceSelectionActive: Send<"hud-overlay-set-source-selection-active">;
	hudOverlayDrag: Send<"hud-overlay-drag">;
	/** Reports a bar offset the renderer settled on (CSS drag or viewport clamp). */
	hudOverlayReportBarOffset: Send<"hud-overlay-report-bar-offset">;
	getHudOverlayBarLayout: Invoke<"get-hud-overlay-bar-layout">;
	onHudOverlayBarLayoutChanged: Subscribe<"hud-overlay-bar-layout-changed">;
	onHudOverlayVisibilityChanged: Subscribe<"hud-overlay-visibility-changed">;
	hudOverlayHide: Send<"hud-overlay-hide">;
	hudOverlayClose: Send<"hud-overlay-close">;
	getEditorMode: Invoke<"get-editor-mode">;
	onEditorModeChanged: Subscribe<"editor-mode-changed">;
	hudOverlayRendererReady: Send<"hud-overlay-renderer-ready">;
	hudOverlaySetWebcamPreviewVisible: Send<"hud-overlay-set-webcam-preview-visible">;
	getHudOverlayCaptureProtection: Invoke<"get-hud-overlay-capture-protection">;
	setHudOverlayCaptureProtection: Invoke<"set-hud-overlay-capture-protection">;

	// Assets
	/** Fixed for the lifetime of the process, so the preload asks main once. */
	getAssetBasePath: Invoke<"get-asset-base-path">;
	listAssetDirectory: Invoke<"list-asset-directory">;
	readLocalFile: Invoke<"read-local-file">;
	generateWallpaperThumbnail: Invoke<"generate-wallpaper-thumbnail">;

	// Native video export
	probeNativeVideoMetadata: Invoke<"probe-native-video-metadata">;
	getExportHardwareInfo: Invoke<"get-export-hardware-info">;
	nativeVideoExportStart: Invoke<"native-video-export-start">;
	nativeVideoExportWriteFrames: (
		sessionId: string,
		frameDataList: Uint8Array[],
	) => Promise<NativeVideoExportWriteResult>;
	nativeVideoExportPrepareAudio?: Invoke<"native-video-export-prepare-audio">;
	nativeVideoExportPrepareMuxAudio?: Invoke<"native-video-export-prepare-mux-audio">;
	/** Settles this session's pending frame writes once the encoder has finished. */
	nativeVideoExportFinish: (
		sessionId: string,
		options?: NativeVideoExportFinishOptions,
	) => Promise<InvokeResult<"native-video-export-finish">>;
	/** Settles this session's pending frame writes as failed. */
	nativeVideoExportCancel: Invoke<"native-video-export-cancel">;
	muxExportedVideoAudio: Invoke<"mux-exported-video-audio">;
	muxExportedVideoAudioFromPath: Invoke<"mux-exported-video-audio-from-path">;
	openExportStream: Invoke<"export-stream-open">;
	writeExportStreamChunk: Invoke<"export-stream-write">;
	closeExportStream: Invoke<"export-stream-close">;
	finalizeExportedVideo: Invoke<"finalize-exported-video">;
	discardExportedTemp: Invoke<"discard-exported-temp">;
	/** Converts an app-owned MP4 export temp into a looping GIF temp (the MP4 is removed). */
	convertExportToGif: Invoke<"export-convert-to-gif">;
	cancelExportGifConversion: Invoke<"export-convert-to-gif-cancel">;
	onExportGifProgress: Subscribe<"export-gif-progress">;
	saveExportedVideo: Invoke<"save-exported-video">;
	writeExportedVideoToPath: Invoke<"write-exported-video-to-path">;
	copyFileToClipboard: Invoke<"copy-file-to-clipboard">;

	// Audio
	getVideoAudioFallbackPaths: Invoke<"get-video-audio-fallback-paths">;
	/** Cleaned ("Clean up voice") copy of a mic sidecar; see src/lib/voiceCleanup.ts. */
	cleanMicTrack: Invoke<"clean-mic-track">;
	onVoiceCleanupProgress: Subscribe<"voice-cleanup-progress">;
	/**
	 * Resolves once a just-stopped recording's background system + microphone mix
	 * has finished (immediately when there is none). `status` is null without a mix.
	 */
	waitForRecordingAudioMix: Invoke<"wait-for-recording-audio-mix">;
	onRecordingAudioMixStatus: Subscribe<"recording-audio-mix-status">;
	/**
	 * Silences of the recording's audible mix (every source quiet), on video time (ms).
	 * `hasAudio: false` when no source has an audio track.
	 */
	detectRecordingSilences?: Invoke<"detect-recording-silences">;
	/** Per-millisecond audio peaks of a local file's first audio track (null: no audio). */
	getAudioWaveformPeaks?: Invoke<"get-audio-waveform-peaks">;
	getLocalMediaUrl: Invoke<"get-local-media-url">;

	// Sources, capture picker and navigation
	getSources: Invoke<"get-sources">;
	showRecordingPermissions: Invoke<"show-recording-permissions">;
	onRecordingPermissionsRequested: Subscribe<"recording-permissions-requested">;
	showRecordingHud: Invoke<"show-recording-hud">;
	showProjectDashboard: Invoke<"show-project-dashboard">;
	switchToEditor: Invoke<"switch-to-editor">;
	/** End of a recording: opens the editor, or the after-recording card when Preferences say so. */
	finishRecording: Invoke<"recording-finished">;
	getAfterRecordingCard: Invoke<"after-recording-card:get">;
	/** The recorder finished a carded recording's background work (webcam, audio, mux). */
	markAfterRecordingReady: Invoke<"after-recording-card:recording-ready">;
	runAfterRecordingCardAction: Invoke<"after-recording-card:action">;
	onAfterRecordingCardChanged: Subscribe<"after-recording-card-changed">;
	onRecordingLibraryChanged: Subscribe<"recording-library-changed">;
	openSourceSelector: Invoke<"open-source-selector">;
	selectSource: Invoke<"select-source">;
	/** Opens the capture picker on every display and resolves when it closes. */
	pickCaptureTarget: Invoke<"pick-capture-target">;
	completeCapturePick: Invoke<"complete-capture-pick">;
	getCapturePickerContext: Invoke<"get-capture-picker-context">;
	/** Reveals the picker window once it has painted its first state. */
	capturePickerReady: Send<"capture-picker-ready">;
	getSelectedSource: Invoke<"get-selected-source">;
	onSelectedSourceChanged: Subscribe<"selected-source-changed">;

	// Recording
	startNativeScreenRecording: Invoke<"start-native-screen-recording">;
	stopNativeScreenRecording: Invoke<"stop-native-screen-recording">;
	recoverNativeScreenRecording: Invoke<"recover-native-screen-recording">;
	discardNativeScreenRecording: Invoke<"discard-native-screen-recording">;
	/** Recordings a crash cut short, found at launch by their capture marker. */
	listUnfinishedRecordings: Invoke<"list-unfinished-recordings">;
	recoverUnfinishedRecording: Invoke<"recover-unfinished-recording">;
	discardUnfinishedRecording: Invoke<"discard-unfinished-recording">;
	confirmKeepInterruptedRecording: Invoke<"confirm-keep-interrupted-recording">;
	getLastNativeCaptureDiagnostics: Invoke<"get-last-native-capture-diagnostics">;
	pauseNativeScreenRecording: Invoke<"pause-native-screen-recording">;
	resumeNativeScreenRecording: Invoke<"resume-native-screen-recording">;
	pauseCursorCapture: Invoke<"pause-cursor-capture">;
	resumeCursorCapture: Invoke<"resume-cursor-capture">;
	storeRecordedVideo: Invoke<"store-recorded-video">;
	openRecordingFileStream: Invoke<"open-recording-file-stream">;
	appendRecordingFileStream: Invoke<"append-recording-file-stream">;
	closeRecordingFileStream: Invoke<"close-recording-file-stream">;
	discardRecordingFileStream: Invoke<"discard-recording-file-stream">;
	storeMicrophoneSidecar: Invoke<"store-microphone-sidecar">;
	setRecordingState: Invoke<"set-recording-state">;
	getCursorTelemetry: Invoke<"get-cursor-telemetry">;
	setCursorTelemetry: Invoke<"set-cursor-telemetry">;
	/** Keystrokes recorded with the video (opt-in); see src/lib/keystrokes.ts. */
	getKeystrokeTelemetry: Invoke<"get-keystroke-telemetry">;
	onRecordingStateChanged: Subscribe<"recording-state-changed">;
	onRecordingInterrupted: Subscribe<"recording-interrupted">;

	// Global hotkeys
	onGlobalHotkey: Subscribe<"global-hotkey">;
	getGlobalHotkeys: Invoke<"get-global-hotkeys">;
	setGlobalHotkey: Invoke<"set-global-hotkey">;
	setGlobalHotkeysSuspended: Invoke<"set-global-hotkeys-suspended">;

	// System
	writeClipboardText: Invoke<"write-clipboard-text">;
	openExternalUrl: Invoke<"open-external-url">;
	getAccessibilityPermissionStatus: Invoke<"get-accessibility-permission-status">;
	requestAccessibilityPermission: Invoke<"request-accessibility-permission">;
	getScreenRecordingPermissionStatus: Invoke<"get-screen-recording-permission-status">;
	openScreenRecordingPreferences: Invoke<"open-screen-recording-preferences">;
	openAccessibilityPreferences: Invoke<"open-accessibility-preferences">;
	/** macOS privacy status for `kind`. */
	getMediaAccessStatus: Invoke<"get-media-access-status">;
	/** Asks the first time; after that opens System Settings for `kind`. */
	requestMediaAccess: Invoke<"request-media-access">;

	// File pickers and captions
	openVideoFilePicker: Invoke<"open-video-file-picker">;
	openAudioFilePicker: Invoke<"open-audio-file-picker">;
	openWhisperExecutablePicker: Invoke<"open-whisper-executable-picker">;
	openWhisperModelPicker: Invoke<"open-whisper-model-picker">;
	getWhisperSmallModelStatus: Invoke<"get-whisper-small-model-status">;
	downloadWhisperSmallModel: Invoke<"download-whisper-small-model">;
	cancelWhisperModelDownload?: Invoke<"cancel-whisper-model-download">;
	deleteWhisperSmallModel: Invoke<"delete-whisper-small-model">;
	onWhisperSmallModelDownloadProgress: Subscribe<"whisper-small-model-download-progress">;
	generateAutoCaptions: Invoke<"generate-auto-captions">;
	analyzeVisionFrames: Invoke<"analyze-vision-frames">;
	cancelVisionAnalysis: Invoke<"cancel-vision-analysis">;
	importCaptionsFile?: Invoke<"import-captions-file">;
	exportCaptionsFile?: Invoke<"export-captions-file">;

	// Editor session and recordings library
	setCurrentVideoPath: Invoke<"set-current-video-path">;
	setCurrentRecordingSession: Invoke<"set-current-recording-session">;
	onRecordingSessionChanged: Subscribe<"recording-session-changed">;
	getCurrentRecordingSession: Invoke<"get-current-recording-session">;
	getCurrentVideoPath: Invoke<"get-current-video-path">;
	getRecordingThumbnail: Invoke<"get-recording-thumbnail">;
	finishRecordingImport: Invoke<"finish-recording-import">;
	cancelRecordingImport: Invoke<"cancel-recording-import">;
	getProjectPreview: Invoke<"get-project-preview">;
	listRecordings: Invoke<"list-recordings">;
	setRecordingsRemoved: Invoke<"set-recordings-removed">;
	importRecording: Invoke<"import-recording">;
	deleteRecordingFile: Invoke<"delete-recording-file">;
	revealInFolder: Invoke<"reveal-in-folder">;
	openRecordingsFolder: Invoke<"open-recordings-folder">;
	getRecordingsDirectory: Invoke<"get-recordings-directory">;
	chooseRecordingsDirectory: Invoke<"choose-recordings-directory">;

	// Projects
	/** `untitledName` is the new project's name in the app language; the file is named after it. */
	createProjectFile: Invoke<"create-project-file">;
	renameLibraryProject: Invoke<"rename-library-project">;
	trashProjectFiles: Invoke<"trash-project-files">;
	saveProjectFile: Invoke<"save-project-file">;
	saveProjectFileNamed: Invoke<"save-project-file-named">;
	loadProjectFile: Invoke<"load-project-file">;
	loadCurrentProjectFile: Invoke<"load-current-project-file">;
	getProjectsDirectory: Invoke<"get-projects-directory">;
	onProjectThumbnailReady: Subscribe<"project-library-thumbnail-ready">;
	listProjectFiles: Invoke<"list-project-files">;
	openProjectFileAtPath: Invoke<"open-project-file-at-path">;

	// Updates
	installDownloadedUpdate: Invoke<"install-downloaded-update">;
	downloadAvailableUpdate: Invoke<"download-available-update">;
	deferDownloadedUpdate: Invoke<"defer-downloaded-update">;
	dismissUpdateToast: Invoke<"dismiss-update-toast">;
	getCurrentUpdateToastPayload: Invoke<"get-current-update-toast-payload">;
	getExperimentalUpdatesEnabled: Invoke<"get-experimental-updates-enabled">;
	setExperimentalUpdatesEnabled: Invoke<"set-experimental-updates-enabled">;
	previewUpdateToast: Invoke<"preview-update-toast">;
	checkForAppUpdates: Invoke<"check-for-app-updates">;
	onUpdateToastStateChanged: Subscribe<"update-toast-state">;

	// Menus and windows
	onMenuLoadProject: Subscribe<"menu-load-project">;
	/** A project file opened from Finder while this editor is open. */
	onOpenProjectFileRequest: Subscribe<"open-project-file-request">;
	onMenuSaveProject: Subscribe<"menu-save-project">;
	onMenuSaveProjectAs: Subscribe<"menu-save-project-as">;
	onMenuOpenPreferences: Subscribe<"menu-open-preferences">;
	getWindowChrome: Invoke<"get-window-chrome">;
	onWindowChromeChanged: Subscribe<"window-chrome-changed">;

	// Settings
	getShortcuts: Invoke<"get-shortcuts">;
	saveShortcuts: Invoke<"save-shortcuts">;
	getEditorStartupView: () => "home" | "editor";
	getAppSetting: (key: string) => unknown;
	setAppSetting: (key: string, value: unknown) => boolean;
	setHasUnsavedChanges: Send<"set-has-unsaved-changes">;
	/** Main asks the editor to save before closing; the callback resolves to whether it saved. */
	onRequestSaveBeforeClose: (callback: () => Promise<boolean>) => () => void;
	/** Returns the app version from package.json */
	getAppVersion: Invoke<"app:getVersion">;
	/** Returns the configured remote announcement feed, or null when unavailable. */
	getAnnouncements: Invoke<"announcements:get">;
	/** Recording preferences (mic, system audio, webcam) */
	getRecordingPreferences: Invoke<"get-recording-preferences">;
	getRecordingAudioLabConfig: Invoke<"get-recording-audio-lab-config">;
	setRecordingPreferences: Invoke<"set-recording-preferences">;
	/** Countdown timer before recording */
	getCountdownDelay: Invoke<"get-countdown-delay">;
	setCountdownDelay: Invoke<"set-countdown-delay">;
	/** Fastest refresh rate (Hz) among connected displays; 0 when unknown. */
	getMaxDisplayRefreshRate: Invoke<"get-max-display-refresh-rate">;
	finishRecordingStartup: Invoke<"finish-recording-startup">;
	startCountdown: Invoke<"start-countdown">;
	cancelCountdown: Invoke<"cancel-countdown">;
	getActiveCountdown: Invoke<"get-active-countdown">;
	onCountdownTick: Subscribe<"countdown-tick">;
}
