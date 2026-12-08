import { app } from "electron";
import { getOpenEditorWindows } from "../../hudEditorModeState";
import { ipcState, onCurrentVideoPathChange } from "../../ipcCore/state";
import {
	type BackgroundAudioMixer,
	backgroundAudioMixer,
	isSameRecordingPath,
} from "./backgroundAudioMix";

type EditorWindow = {
	webContents: { on: (event: "did-navigate", listener: () => void) => unknown };
};

/**
 * Which recordings an open editor may still be reading. `currentVideoPath` alone is not
 * enough: main sets it at Stop before the editor has switched to the new recording, and
 * an editor that is not reloaded (or a second editor window) keeps showing the previous
 * one. So every recording that was the current video while an editor document was
 * loaded stays held until that document is gone: the window reloads (the recording
 * flow reloads it after Stop) or closes.
 */
export function createEditorRecordingHold<W extends EditorWindow>(io: {
	getEditorWindows: () => W[];
	getCurrentVideoPath: () => string | null;
	/** An editor document went away: its recordings may be free now. */
	onRelease: () => void;
}) {
	const shown = new WeakMap<W, Set<string>>();
	const shownBy = (window: W) => {
		let paths = shown.get(window);
		if (!paths) {
			const created = new Set<string>();
			paths = created;
			shown.set(window, created);
			// A reload replaces the document and every media element that read the files.
			window.webContents.on("did-navigate", () => {
				created.clear();
				io.onRelease();
			});
		}
		return paths;
	};
	return {
		currentVideoChanged(previous: string | null) {
			const current = io.getCurrentVideoPath();
			for (const window of io.getEditorWindows()) {
				const paths = shownBy(window);
				if (previous) paths.add(previous);
				if (current) paths.add(current);
			}
		},
		isHeld(videoPath: string) {
			const windows = io.getEditorWindows();
			if (windows.length === 0) return false;
			if (isSameRecordingPath(io.getCurrentVideoPath(), videoPath)) return true;
			return windows.some((window) =>
				[...(shown.get(window) ?? [])].some((path) => isSameRecordingPath(path, videoPath)),
			);
		},
	};
}

/**
 * Ties the background audio mix to the app: a staged mix replaces its video only while
 * no editor may be reading that recording (see {@link createEditorRecordingHold}), is
 * re-checked whenever that may have changed, and is finished at quit.
 */
export function installBackgroundAudioMixLifecycle(
	mixer: BackgroundAudioMixer = backgroundAudioMixer,
) {
	const hold = createEditorRecordingHold({
		getEditorWindows: getOpenEditorWindows,
		getCurrentVideoPath: () => ipcState.currentVideoPath,
		onRelease: () => mixer.schedulePublishCheck(),
	});
	mixer.setHoldPredicate((videoPath) => hold.isHeld(videoPath));
	onCurrentVideoPathChange((previous) => {
		hold.currentVideoChanged(previous);
		mixer.schedulePublishCheck();
	});
	app.on("browser-window-created", (_event, window) => {
		window.once("closed", () => mixer.schedulePublishCheck());
	});
	// Every window is closed by now, so nothing reads the recordings any more.
	app.on("will-quit", () => mixer.shutdown());
}
