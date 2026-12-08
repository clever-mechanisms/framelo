import { contextBridge, ipcRenderer } from "electron";
import type {
	EventArgs,
	EventChannel,
	InvokeArgs,
	InvokeChannel,
	InvokeResult,
	SendArgs,
	SendChannel,
	SyncArgs,
	SyncChannel,
	SyncResult,
} from "../shared/ipc/contract";
import type { ElectronAPI } from "../shared/ipc/electronApi";
import type { NativeVideoExportWriteResult } from "../shared/ipc/types";

function invoke<K extends InvokeChannel>(
	channel: K,
	...args: InvokeArgs<K>
): Promise<InvokeResult<K>> {
	return ipcRenderer.invoke(channel, ...args);
}

function send<K extends SendChannel>(channel: K, ...args: SendArgs<K>) {
	ipcRenderer.send(channel, ...args);
}

function sendSync<K extends SyncChannel>(channel: K, ...args: SyncArgs<K>): SyncResult<K> {
	return ipcRenderer.sendSync(channel, ...args);
}

function subscribe<K extends EventChannel>(
	channel: K,
	callback: (...args: EventArgs<K>) => void,
): () => void {
	const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) =>
		callback(...(args as EventArgs<K>));
	ipcRenderer.on(channel, listener);
	return () => ipcRenderer.removeListener(channel, listener);
}

const nativeVideoExportWriteRequests = new Map<
	number,
	{
		sessionId: string;
		resolve: (result: NativeVideoExportWriteResult) => void;
	}
>();

let assetBasePathRequest: Promise<string | null> | null = null;
let nextNativeVideoExportWriteRequestId = 1;
let nativeVideoExportWriteResultListenerAttached = false;

function ensureNativeVideoExportWriteResultListener() {
	if (nativeVideoExportWriteResultListenerAttached) {
		return;
	}

	nativeVideoExportWriteResultListenerAttached = true;
	subscribe("native-video-export-write-frame-result", (payload) => {
		if (typeof payload?.requestId !== "number") {
			return;
		}

		const pendingRequest = nativeVideoExportWriteRequests.get(payload.requestId);
		if (!pendingRequest) {
			return;
		}

		nativeVideoExportWriteRequests.delete(payload.requestId);
		pendingRequest.resolve({
			success: payload.success === true,
			error: payload.error,
		});
	});
}

function settleNativeVideoExportPendingRequests(
	sessionId: string,
	result: NativeVideoExportWriteResult,
) {
	for (const [requestId, pendingRequest] of nativeVideoExportWriteRequests.entries()) {
		if (pendingRequest.sessionId !== sessionId) {
			continue;
		}

		nativeVideoExportWriteRequests.delete(requestId);
		pendingRequest.resolve(result);
	}
}

/** Native menus can open an editor before React has mounted its dashboard listeners. */
function subscribeEditorMenu(channel: "menu-load-project" | "menu-open-preferences") {
	const listeners = new Set<() => void>();
	let pending = false;
	subscribe(channel, () => {
		pending = listeners.size === 0;
		for (const listener of listeners) listener();
	});
	return (listener: () => void) => {
		listeners.add(listener);
		if (pending) {
			pending = false;
			listener();
		}
		return () => {
			listeners.delete(listener);
		};
	};
}

const pendingHudSettings = new Set<Promise<unknown>>();
function trackHudSettings<T>(read: Promise<T>): Promise<T> {
	pendingHudSettings.add(read);
	const done = () => pendingHudSettings.delete(read);
	void read.then(done, done);
	return read;
}

const electronAPI = {
	hudOverlaySetIgnoreMouse: (ignore) => send("hud-overlay-set-ignore-mouse", ignore),
	hudOverlaySetSourceSelectionActive: (active) =>
		send("hud-overlay-set-source-selection-active", active),
	hudOverlayDrag: (phase, screenX, screenY, details) =>
		send("hud-overlay-drag", phase, screenX, screenY, details),
	hudOverlayReportBarOffset: (x, y, epoch) => send("hud-overlay-report-bar-offset", x, y, epoch),
	getHudOverlayBarLayout: () => invoke("get-hud-overlay-bar-layout"),
	onHudOverlayBarLayoutChanged: (callback) =>
		subscribe("hud-overlay-bar-layout-changed", callback),
	onHudOverlayVisibilityChanged: (callback) =>
		subscribe("hud-overlay-visibility-changed", callback),
	hudOverlayHide: () => send("hud-overlay-hide"),
	hudOverlayClose: () => send("hud-overlay-close"),
	getEditorMode: () => invoke("get-editor-mode"),
	onEditorModeChanged: (callback) => subscribe("editor-mode-changed", callback),
	hudOverlayRendererReady: () => send("hud-overlay-renderer-ready"),
	hudOverlaySetWebcamPreviewVisible: (visible) =>
		send("hud-overlay-set-webcam-preview-visible", visible),
	getHudOverlayCaptureProtection: () => invoke("get-hud-overlay-capture-protection"),
	setHudOverlayCaptureProtection: (enabled) =>
		invoke("set-hud-overlay-capture-protection", enabled),
	getAssetBasePath: () => {
		// Fixed for the lifetime of the process; the editor asks dozens of times while loading.
		assetBasePathRequest ??= invoke("get-asset-base-path");
		return assetBasePathRequest;
	},
	listAssetDirectory: (relativeDir) => invoke("list-asset-directory", relativeDir),
	readLocalFile: (filePath) => invoke("read-local-file", filePath),
	generateWallpaperThumbnail: (filePath) => invoke("generate-wallpaper-thumbnail", filePath),
	probeNativeVideoMetadata: (filePath) => invoke("probe-native-video-metadata", filePath),
	getExportHardwareInfo: () => invoke("get-export-hardware-info"),
	nativeVideoExportStart: (options) => invoke("native-video-export-start", options),
	nativeVideoExportWriteFrames: (sessionId, frameDataList) => {
		ensureNativeVideoExportWriteResultListener();

		return new Promise<NativeVideoExportWriteResult>((resolve) => {
			const requestId = nextNativeVideoExportWriteRequestId++;
			nativeVideoExportWriteRequests.set(requestId, {
				sessionId,
				resolve,
			});

			send("native-video-export-write-frames-async", {
				sessionId,
				requestId,
				frameDataList,
			});
		});
	},
	nativeVideoExportPrepareAudio: (sessionId, payload) =>
		invoke("native-video-export-prepare-audio", sessionId, payload),
	nativeVideoExportPrepareMuxAudio: (sessionId, options) =>
		invoke("native-video-export-prepare-mux-audio", sessionId, options),
	nativeVideoExportFinish: (sessionId, options) => {
		return invoke("native-video-export-finish", sessionId, options).then((result) => {
			settleNativeVideoExportPendingRequests(
				sessionId,
				result?.success
					? { success: true }
					: {
							success: false,
							error:
								typeof result?.error === "string"
									? result.error
									: "Native video export session finished before all frame writes settled.",
						},
			);

			return result;
		});
	},
	nativeVideoExportCancel: (sessionId) => {
		return invoke("native-video-export-cancel", sessionId).finally(() => {
			settleNativeVideoExportPendingRequests(sessionId, {
				success: false,
				error: "Native video export session was cancelled",
			});
		});
	},
	muxExportedVideoAudio: (videoData, options) =>
		invoke("mux-exported-video-audio", videoData, options),
	muxExportedVideoAudioFromPath: (videoPath, options) =>
		invoke("mux-exported-video-audio-from-path", videoPath, options),
	openExportStream: (options) => invoke("export-stream-open", options),
	writeExportStreamChunk: (streamId, position, chunk) =>
		invoke("export-stream-write", streamId, position, chunk),
	closeExportStream: (streamId, options) => invoke("export-stream-close", streamId, options),
	finalizeExportedVideo: (payload) => invoke("finalize-exported-video", payload),
	discardExportedTemp: (tempPath) => invoke("discard-exported-temp", tempPath),
	convertExportToGif: (payload) => invoke("export-convert-to-gif", payload),
	cancelExportGifConversion: (jobId) => invoke("export-convert-to-gif-cancel", jobId),
	onExportGifProgress: (callback) => subscribe("export-gif-progress", callback),
	getVideoAudioFallbackPaths: (videoPath) => invoke("get-video-audio-fallback-paths", videoPath),
	cleanMicTrack: (request) => invoke("clean-mic-track", request),
	onVoiceCleanupProgress: (callback) => subscribe("voice-cleanup-progress", callback),
	waitForRecordingAudioMix: (videoPath) => invoke("wait-for-recording-audio-mix", videoPath),
	onRecordingAudioMixStatus: (callback) => subscribe("recording-audio-mix-status", callback),
	getSources: (opts) => invoke("get-sources", opts),
	showRecordingPermissions: () => invoke("show-recording-permissions"),
	onRecordingPermissionsRequested: (callback) =>
		subscribe("recording-permissions-requested", callback),
	showRecordingHud: () => invoke("show-recording-hud"),
	createProjectFile: (data, thumbnail, untitledName) =>
		invoke("create-project-file", data, thumbnail, untitledName),
	renameLibraryProject: (path, name) => invoke("rename-library-project", path, name),
	trashProjectFiles: (paths) => invoke("trash-project-files", paths),
	showProjectDashboard: () => invoke("show-project-dashboard"),
	switchToEditor: () => invoke("switch-to-editor"),
	finishRecording: () => invoke("recording-finished"),
	getAfterRecordingCard: () => invoke("after-recording-card:get"),
	markAfterRecordingReady: (videoPath) =>
		invoke("after-recording-card:recording-ready", videoPath),
	runAfterRecordingCardAction: (action) => invoke("after-recording-card:action", action),
	onAfterRecordingCardChanged: (callback) => subscribe("after-recording-card-changed", callback),
	onRecordingLibraryChanged: (callback) => subscribe("recording-library-changed", callback),
	openSourceSelector: () => invoke("open-source-selector"),
	selectSource: (source) => invoke("select-source", source),
	pickCaptureTarget: () => invoke("pick-capture-target"),
	completeCapturePick: (pick) => invoke("complete-capture-pick", pick),
	getCapturePickerContext: (displayId) => invoke("get-capture-picker-context", displayId),
	capturePickerReady: () => send("capture-picker-ready"),
	getAppShellPreferences: () => invoke("get-app-shell-preferences"),
	setAppShellPreferences: (prefs) => invoke("set-app-shell-preferences", prefs),
	getLastCaptureArea: () => invoke("get-last-capture-area"),
	selectLastCaptureArea: () => invoke("select-last-capture-area"),
	onLastCaptureAreaChanged: (callback) => subscribe("last-capture-area-changed", callback),
	onTrayRecorderCommand: (callback) => {
		const dispose = subscribe("tray-recorder-command", callback);
		// On a cold start the recorder is still loading its audio, camera and countdown defaults.
		let subscribed = true;
		void Promise.allSettled([...pendingHudSettings]).then(() =>
			setTimeout(() => {
				if (subscribed) send("tray-recorder-ready");
			}, 0),
		);
		return () => {
			subscribed = false;
			dispose();
		};
	},
	startAfterRecordingCardDrag: () => send("after-recording-card:start-drag"),
	setAfterRecordingCardCollapsed: (collapsed) =>
		invoke("after-recording-card:set-collapsed", collapsed),
	onAfterRecordingCardGifProgress: (callback) =>
		subscribe("after-recording-card-gif-progress", callback),
	getSelectedSource: () => invoke("get-selected-source"),
	onSelectedSourceChanged: (callback) => subscribe("selected-source-changed", callback),
	startNativeScreenRecording: (source, options) =>
		invoke("start-native-screen-recording", source, options),
	stopNativeScreenRecording: () => invoke("stop-native-screen-recording"),
	recoverNativeScreenRecording: () => invoke("recover-native-screen-recording"),
	discardNativeScreenRecording: () => invoke("discard-native-screen-recording"),
	listUnfinishedRecordings: () => invoke("list-unfinished-recordings"),
	recoverUnfinishedRecording: (videoPath) => invoke("recover-unfinished-recording", videoPath),
	discardUnfinishedRecording: (videoPath) => invoke("discard-unfinished-recording", videoPath),
	confirmKeepInterruptedRecording: () => invoke("confirm-keep-interrupted-recording"),
	getLastNativeCaptureDiagnostics: () => invoke("get-last-native-capture-diagnostics"),
	pauseNativeScreenRecording: () => invoke("pause-native-screen-recording"),
	resumeNativeScreenRecording: () => invoke("resume-native-screen-recording"),
	pauseCursorCapture: async (pausedAtMs) => {
		const result = await invoke("pause-cursor-capture", pausedAtMs);
		if (result.success) send("tray-cursor-pause-changed", true);
		return result;
	},
	resumeCursorCapture: async (resumedAtMs) => {
		const result = await invoke("resume-cursor-capture", resumedAtMs);
		if (result.success) send("tray-cursor-pause-changed", false);
		return result;
	},
	storeRecordedVideo: (videoData, fileName) =>
		invoke("store-recorded-video", videoData, fileName),
	openRecordingFileStream: (fileName) => invoke("open-recording-file-stream", fileName),
	appendRecordingFileStream: (streamId, chunk) =>
		invoke("append-recording-file-stream", streamId, chunk),
	closeRecordingFileStream: (streamId, fileName) =>
		invoke("close-recording-file-stream", streamId, fileName),
	discardRecordingFileStream: (streamId) => invoke("discard-recording-file-stream", streamId),
	storeMicrophoneSidecar: (audioData, videoPath, options) =>
		invoke("store-microphone-sidecar", audioData, videoPath, options),
	setRecordingState: (recording, startedAtMs) =>
		invoke("set-recording-state", recording, startedAtMs),
	getCursorTelemetry: (videoPath) => invoke("get-cursor-telemetry", videoPath),
	setCursorTelemetry: (videoPath, samples) => invoke("set-cursor-telemetry", videoPath, samples),
	getKeystrokeTelemetry: (videoPath) => invoke("get-keystroke-telemetry", videoPath),
	onGlobalHotkey: (callback) => subscribe("global-hotkey", callback),
	getGlobalHotkeys: () => invoke("get-global-hotkeys"),
	setGlobalHotkey: (action, hotkey) => invoke("set-global-hotkey", action, hotkey),
	setGlobalHotkeysSuspended: (suspended) => invoke("set-global-hotkeys-suspended", suspended),
	onRecordingStateChanged: (callback) => subscribe("recording-state-changed", callback),
	onRecordingInterrupted: (callback) => subscribe("recording-interrupted", callback),
	writeClipboardText: (text) => invoke("write-clipboard-text", text),
	openExternalUrl: (url) => invoke("open-external-url", url),
	getAccessibilityPermissionStatus: () => invoke("get-accessibility-permission-status"),
	requestAccessibilityPermission: () => invoke("request-accessibility-permission"),
	getScreenRecordingPermissionStatus: () => invoke("get-screen-recording-permission-status"),
	openScreenRecordingPreferences: () => invoke("open-screen-recording-preferences"),
	openAccessibilityPreferences: () => invoke("open-accessibility-preferences"),
	getMediaAccessStatus: (kind) => invoke("get-media-access-status", kind),
	requestMediaAccess: (kind) => invoke("request-media-access", kind),
	saveExportedVideo: (videoData, fileName, captionSidecar) =>
		invoke("save-exported-video", videoData, fileName, captionSidecar),
	writeExportedVideoToPath: (videoData, outputPath, captionSidecar) =>
		invoke("write-exported-video-to-path", videoData, outputPath, captionSidecar),
	openVideoFilePicker: (options) => invoke("open-video-file-picker", options),
	openAudioFilePicker: () => invoke("open-audio-file-picker"),
	openWhisperExecutablePicker: () => invoke("open-whisper-executable-picker"),
	openWhisperModelPicker: () => invoke("open-whisper-model-picker"),
	getWhisperSmallModelStatus: () => invoke("get-whisper-small-model-status"),
	downloadWhisperSmallModel: (modelId) => invoke("download-whisper-small-model", modelId),
	cancelWhisperModelDownload: (modelId) => invoke("cancel-whisper-model-download", modelId),
	deleteWhisperSmallModel: (target) => invoke("delete-whisper-small-model", target),
	onWhisperSmallModelDownloadProgress: (callback) =>
		subscribe("whisper-small-model-download-progress", callback),
	generateAutoCaptions: (options) => invoke("generate-auto-captions", options),
	analyzeVisionFrames: (request) => invoke("analyze-vision-frames", request),
	cancelVisionAnalysis: (requestId) => invoke("cancel-vision-analysis", requestId),
	importCaptionsFile: () => invoke("import-captions-file"),
	exportCaptionsFile: (options) => invoke("export-captions-file", options),
	setCurrentVideoPath: (path, options) => invoke("set-current-video-path", path, options),
	setCurrentRecordingSession: (session, options) =>
		invoke("set-current-recording-session", session, options),
	onRecordingSessionChanged: (callback) => subscribe("recording-session-changed", callback),
	getCurrentRecordingSession: () => invoke("get-current-recording-session"),
	getCurrentVideoPath: () => invoke("get-current-video-path"),
	getRecordingThumbnail: (filePath) => invoke("get-recording-thumbnail", filePath),
	finishRecordingImport: (keepPath, commit) =>
		invoke("finish-recording-import", keepPath, commit),
	cancelRecordingImport: () => invoke("cancel-recording-import"),
	getProjectPreview: (projectPath) => invoke("get-project-preview", projectPath),
	listRecordings: (includeSources) => invoke("list-recordings", includeSources),
	setRecordingsRemoved: (paths, removed) => invoke("set-recordings-removed", paths, removed),
	importRecording: (currentPath, recordingPath, webcam) =>
		invoke("import-recording", currentPath, recordingPath, webcam),
	deleteRecordingFile: (filePath) => invoke("delete-recording-file", filePath),
	detectRecordingSilences: (options) => invoke("detect-recording-silences", options),
	getAudioWaveformPeaks: (filePath) => invoke("get-audio-waveform-peaks", filePath),
	getLocalMediaUrl: (filePath) => invoke("get-local-media-url", filePath),
	saveProjectFile: (projectData, suggestedName, existingProjectPath, thumbnailDataUrl) =>
		invoke(
			"save-project-file",
			projectData,
			suggestedName,
			existingProjectPath,
			thumbnailDataUrl,
		),
	saveProjectFileNamed: (projectData, projectName, thumbnailDataUrl, mode) =>
		invoke("save-project-file-named", projectData, projectName, thumbnailDataUrl, mode),
	loadProjectFile: () => invoke("load-project-file"),
	loadCurrentProjectFile: () => invoke("load-current-project-file"),
	getProjectsDirectory: () => invoke("get-projects-directory"),
	onProjectThumbnailReady: (callback) => subscribe("project-library-thumbnail-ready", callback),
	listProjectFiles: () => invoke("list-project-files"),
	openProjectFileAtPath: (filePath) => invoke("open-project-file-at-path", filePath),
	installDownloadedUpdate: () => invoke("install-downloaded-update"),
	downloadAvailableUpdate: (installAfterDownload) =>
		invoke("download-available-update", installAfterDownload),
	deferDownloadedUpdate: (delayMs) => invoke("defer-downloaded-update", delayMs),
	dismissUpdateToast: () => invoke("dismiss-update-toast"),
	getCurrentUpdateToastPayload: () => invoke("get-current-update-toast-payload"),
	getExperimentalUpdatesEnabled: () => invoke("get-experimental-updates-enabled"),
	setExperimentalUpdatesEnabled: (enabled) => invoke("set-experimental-updates-enabled", enabled),
	previewUpdateToast: () => invoke("preview-update-toast"),
	checkForAppUpdates: () => invoke("check-for-app-updates"),
	onUpdateToastStateChanged: (callback) => subscribe("update-toast-state", callback),
	onMenuLoadProject: subscribeEditorMenu("menu-load-project"),
	onOpenProjectFileRequest: (callback) => subscribe("open-project-file-request", callback),
	onMenuSaveProject: (callback) => subscribe("menu-save-project", callback),
	onMenuSaveProjectAs: (callback) => subscribe("menu-save-project-as", callback),
	onMenuOpenPreferences: subscribeEditorMenu("menu-open-preferences"),
	getWindowChrome: () => invoke("get-window-chrome"),
	onWindowChromeChanged: (callback) => subscribe("window-chrome-changed", callback),
	revealInFolder: (filePath) => invoke("reveal-in-folder", filePath),
	copyFileToClipboard: (filePath) => invoke("copy-file-to-clipboard", filePath),
	openRecordingsFolder: () => invoke("open-recordings-folder"),
	getRecordingsDirectory: () => invoke("get-recordings-directory"),
	chooseRecordingsDirectory: () => invoke("choose-recordings-directory"),
	getShortcuts: () => invoke("get-shortcuts"),
	saveShortcuts: (shortcuts) => invoke("save-shortcuts", shortcuts),
	getEditorStartupView: () => sendSync("get-editor-startup-view"),
	getAppSetting: (key) => {
		const result = sendSync("app-settings:get", key);
		return result?.success ? (result.value ?? null) : null;
	},
	setAppSetting: (key, value) => {
		const result = sendSync("app-settings:set", key, value);
		return result?.success === true;
	},
	setHasUnsavedChanges: (hasChanges) => send("set-has-unsaved-changes", hasChanges),
	onRequestSaveBeforeClose: (callback) =>
		subscribe("request-save-before-close", async (requestId) => {
			let saved = false;
			try {
				saved = await callback();
			} catch {
				saved = false;
			}
			send("save-before-close-done", saved, requestId);
		}),
	getAppVersion: () => invoke("app:getVersion"),
	getAnnouncements: () => invoke("announcements:get"),
	getRecordingPreferences: () => trackHudSettings(invoke("get-recording-preferences")),
	getRecordingAudioLabConfig: () => invoke("get-recording-audio-lab-config"),
	setRecordingPreferences: (prefs) => invoke("set-recording-preferences", prefs),
	getCountdownDelay: () => trackHudSettings(invoke("get-countdown-delay")),
	setCountdownDelay: (delay) => invoke("set-countdown-delay", delay),
	getMaxDisplayRefreshRate: () => invoke("get-max-display-refresh-rate"),
	finishRecordingStartup: () => invoke("finish-recording-startup"),
	startCountdown: (seconds) => invoke("start-countdown", seconds),
	cancelCountdown: () => invoke("cancel-countdown"),
	getActiveCountdown: () => invoke("get-active-countdown"),
	onCountdownTick: (callback) => subscribe("countdown-tick", callback),
} satisfies ElectronAPI;

contextBridge.exposeInMainWorld("electronAPI", electronAPI);
