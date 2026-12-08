import { BrowserWindow, Notification } from "electron";
import { SYSTEM_STOP_SAVED_MESSAGE } from "../../shared/domain/afterRecording";
import type { AppShellPreferences } from "../../shared/domain/appShell";
import { ipcState } from "../ipcCore/state";
import { registerAfterRecordingCardHandlers } from "./recording/afterRecordingCard";
import { nativeCaptureSession } from "./recording/nativeCaptureSession";
import { registerAnnouncementHandlers } from "./register/announcements";
import { registerAssetHandlers } from "./register/assets";
import { registerCaptionHandlers } from "./register/captions";
import { registerCapturePickerHandlers } from "./register/capturePicker";
import { registerEditorSessionHandlers } from "./register/editorSession";
import { registerExportHandlers } from "./register/export";
import { registerPermissionHandlers } from "./register/permissions";
import { registerProjectHandlers } from "./register/project";
import { registerRecordingHandlers } from "./register/recording";
import { registerRecordingImportHandlers } from "./register/recordingImport";
import {
	registerRecordingLibraryHandlers,
	registerRecordingsFolderHandlers,
} from "./register/recordingLibrary";
import { registerSettingsHandlers } from "./register/settings";
import { registerSourceHandlers } from "./register/sources";
import { registerUnfinishedRecordingHandlers } from "./register/unfinishedRecordings";
import { registerVisionHandlers } from "./register/vision";
import { registerVoiceCleanupHandlers } from "./register/voiceCleanup";

export { cleanupAllExportStreams } from "./export/exportStream";
export { cleanupNativeVideoExportSessions } from "./export/native-video";

/** Returns the currently selected source ID for setDisplayMediaRequestHandler */
export function getSelectedSourceId(): string | null {
	return (ipcState.selectedSource?.id as string | null) ?? null;
}

export function registerIpcHandlers(
	createEditorWindow: () => void,
	createSourceSelectorWindow: () => BrowserWindow,
	getSourceSelectorWindow: () => BrowserWindow | null,
	onRecordingStateChange?: (recording: boolean) => void,
	shell?: {
		apply: (prefs: AppShellPreferences) => void;
		paused: (paused: boolean) => void;
		refreshRecent: () => void;
	},
) {
	const { switchToEditor, openDashboard } = registerSourceHandlers({
		createEditorWindow,
		createSourceSelectorWindow,
		getSourceSelectorWindow,
	});
	registerCapturePickerHandlers();
	const showRecovered = registerAfterRecordingCardHandlers({
		openEditor: switchToEditor,
		libraryChanged: shell?.refreshRecent,
		onEditorPresented: (videoPath) => {
			// The editor flow closes the HUD, taking its renderer toast with it.
			if (
				nativeCaptureSession.wasStoppedFromSharingControls(videoPath) &&
				Notification.isSupported()
			) {
				new Notification({
					title: "Framelo",
					body: SYSTEM_STOP_SAVED_MESSAGE,
					silent: true,
				}).show();
			}
		},
	});
	registerRecordingHandlers(onRecordingStateChange, shell?.paused, showRecovered);
	registerUnfinishedRecordingHandlers();
	registerPermissionHandlers();
	registerAnnouncementHandlers();
	registerAssetHandlers();
	registerExportHandlers();
	registerCaptionHandlers();
	registerVisionHandlers();
	registerProjectHandlers();
	registerRecordingImportHandlers();
	registerRecordingLibraryHandlers();
	registerRecordingsFolderHandlers();
	registerEditorSessionHandlers();
	registerSettingsHandlers(shell?.apply);
	registerVoiceCleanupHandlers();
	return openDashboard;
}
