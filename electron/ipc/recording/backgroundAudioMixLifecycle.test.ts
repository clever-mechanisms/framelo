import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: { on: vi.fn(), getPath: () => "/tmp" },
	BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("../../hudEditorModeState", () => ({ getOpenEditorWindows: () => [] }));

import { createEditorRecordingHold } from "./backgroundAudioMixLifecycle";

function editorWindow() {
	return { webContents: new EventEmitter() };
}

function setup() {
	let windows: Array<ReturnType<typeof editorWindow>> = [];
	let current: string | null = null;
	const onRelease = vi.fn();
	const hold = createEditorRecordingHold({
		getEditorWindows: () => windows,
		getCurrentVideoPath: () => current,
		onRelease,
	});
	return {
		hold,
		onRelease,
		setWindows: (next: typeof windows) => {
			windows = next;
		},
		/** As main's setCurrentVideoPath does: update, then report the previous path. */
		setCurrent: (next: string | null) => {
			const previous = current;
			current = next;
			if (previous !== next) hold.currentVideoChanged(previous);
		},
	};
}

describe("editor recording hold", () => {
	it("holds the current recording only while an editor window is open", () => {
		const { hold, setWindows, setCurrent } = setup();
		setCurrent("/rec/recording-1.mp4");
		expect(hold.isHeld("/rec/recording-1.mp4")).toBe(false);

		setWindows([editorWindow()]);
		expect(hold.isHeld("/rec/recording-1.mp4")).toBe(true);
		expect(hold.isHeld("/rec/recording-2.mp4")).toBe(false);
	});

	it("keeps holding a recording the editor still shows after Stop moved the current video on", () => {
		const { hold, setWindows, setCurrent } = setup();
		// The editor opened on recording 1 after its Stop had made it current.
		setCurrent("/rec/recording-1.mp4");
		const editor = editorWindow();
		setWindows([editor]);

		// A second recording stops; main makes it current before the editor switches.
		setCurrent("/rec/recording-2.mp4");
		expect(hold.isHeld("/rec/recording-1.mp4")).toBe(true);
		expect(hold.isHeld("/rec/recording-2.mp4")).toBe(true);

		// So does a second editor window opened on recording 2.
		setWindows([editor, editorWindow()]);
		expect(hold.isHeld("/rec/recording-1.mp4")).toBe(true);
	});

	it("releases the recordings of an editor document once it reloads or closes", () => {
		const { hold, onRelease, setWindows, setCurrent } = setup();
		const editor = editorWindow();
		setWindows([editor]);
		setCurrent("/rec/recording-1.mp4");
		setCurrent("/rec/recording-2.mp4");

		// The recording flow reloads the editor on the new recording.
		editor.webContents.emit("did-navigate");
		expect(onRelease).toHaveBeenCalledOnce();
		expect(hold.isHeld("/rec/recording-1.mp4")).toBe(false);
		expect(hold.isHeld("/rec/recording-2.mp4")).toBe(true);

		setCurrent("/rec/recording-3.mp4");
		setWindows([]);
		expect(hold.isHeld("/rec/recording-2.mp4")).toBe(false);
		expect(hold.isHeld("/rec/recording-3.mp4")).toBe(false);
	});
});
