import { BrowserWindow } from "electron";
import { ipcState } from "../ipcCore/state";
import { registerAfterRecordingCardHandlers } from "./recording/afterRecordingCard";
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
) {
	const { switchToEditor } = registerSourceHandlers({
		createEditorWindow,
		createSourceSelectorWindow,
		getSourceSelectorWindow,
	});
	registerCapturePickerHandlers();
	registerAfterRecordingCardHandlers({ openEditor: switchToEditor });
	registerRecordingHandlers(onRecordingStateChange);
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
	registerSettingsHandlers();
	registerVoiceCleanupHandlers();
}
