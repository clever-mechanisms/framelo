import { app, BrowserWindow, type WebContents } from "electron";
import {
	getAfterRecordingCardBounds,
	getAfterRecordingCollapsedBounds,
} from "../src/lib/afterRecording";
import {
	createAppWindow,
	getScreen,
	loadRendererWindow,
	SECURE_WEB_PREFERENCES,
} from "./appWindow";
import { getHudOverlayWindow } from "./hudOverlayState";
import * as ipc from "./ipcCore/typedIpc";

/** Shows a capture picker that never reported ready. */
const CAPTURE_PICKER_READY_TIMEOUT_MS = 1500;

/** The one window of a kind that is open, forgotten once it closes. */
function createWindowSlot() {
	let current: BrowserWindow | null = null;
	return {
		get(): BrowserWindow | null {
			return current && !current.isDestroyed() ? current : null;
		},
		hold(win: BrowserWindow) {
			current = win;
			win.on("closed", () => {
				if (current === win) current = null;
			});
		},
		/** Forgets the window and hands it over, for closing. */
		release(): BrowserWindow | null {
			const win = current;
			current = null;
			return win;
		},
	};
}

const afterRecordingCard = createWindowSlot();
const areaRecordingBorder = createWindowSlot();
/** The open picker overlays, one per display. */
const capturePickers = { windows: [] as BrowserWindow[] };

export function getAfterRecordingCardWindow(): BrowserWindow | null {
	return afterRecordingCard.get();
}

/** Shows the after-recording card on the recorder bar's display, creating it on demand. */
export function showAfterRecordingCardWindow(): BrowserWindow {
	const hud = getHudOverlayWindow();
	const display = hud
		? getScreen().getDisplayMatching(hud.getBounds())
		: getScreen().getPrimaryDisplay();
	const bounds = getAfterRecordingCardBounds(display.workArea);
	const existing = getAfterRecordingCardWindow();
	if (existing) {
		existing.setBounds(bounds, false);
		if (!existing.isVisible()) existing.show();
		existing.moveTop();
		return existing;
	}

	const win = createAppWindow({
		...bounds,
		frame: false,
		transparent: true,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		alwaysOnTop: true,
		skipTaskbar: true,
		hasShadow: false,
		show: false,
		focusable: true,
		backgroundColor: "#00000000",
	});
	win.setAlwaysOnTop(true, "status");
	win.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: true,
		skipTransformProcessType: true,
	});
	afterRecordingCard.hold(win);
	win.once("ready-to-show", () => {
		if (!win.isDestroyed()) win.show();
	});
	void loadRendererWindow(win, { windowType: "after-recording-card" });
	return win;
}

export function setAfterRecordingCardCollapsed(collapsed: boolean) {
	const win = afterRecordingCard.get();
	if (!win) return false;
	const area = getScreen().getDisplayMatching(win.getBounds()).workArea;
	win.setBounds(
		collapsed ? getAfterRecordingCollapsedBounds(area) : getAfterRecordingCardBounds(area),
		false,
	);
	return true;
}

export function closeAfterRecordingCardWindow(): void {
	const win = afterRecordingCard.release();
	if (win && !win.isDestroyed()) win.destroy();
}

export function createSourceSelectorWindow(): BrowserWindow {
	const { width, height } = getScreen().getPrimaryDisplay().workAreaSize;

	const win = createAppWindow({
		width: 620,
		height: 420,
		minHeight: 350,
		maxHeight: 500,
		x: Math.round((width - 620) / 2),
		y: Math.round((height - 420) / 2),
		frame: false,
		resizable: false,
		alwaysOnTop: true,
		transparent: true,
		show: false,
		backgroundColor: "#00000000",
	});

	win.webContents.on("did-finish-load", () => {
		setTimeout(() => {
			if (!win.isDestroyed()) {
				win.show();
			}
		}, 100);
	});

	void loadRendererWindow(win, { windowType: "source-selector" });

	return win;
}

/** Shows the countdown window. */
export function presentCountdownWindow(win: BrowserWindow): void {
	if (win.isDestroyed()) return;
	win.show();
}

/**
 * `showWhenLoaded: false` creates the window hidden so it can load while the capture
 * helper starts; the countdown controller shows it when the countdown begins.
 */
export function createCountdownWindow(options: { showWhenLoaded?: boolean } = {}): BrowserWindow {
	const { showWhenLoaded = true } = options;
	const primaryDisplay = getScreen().getPrimaryDisplay();
	const { width, height } = primaryDisplay.workAreaSize;

	const windowSize = 200;
	const x = Math.floor((width - windowSize) / 2);
	const y = Math.floor((height - windowSize) / 2);

	const win = createAppWindow({
		width: windowSize,
		height: windowSize,
		x: x,
		y: y,
		frame: false,
		transparent: true,
		resizable: false,
		alwaysOnTop: true,
		skipTaskbar: true,
		hasShadow: false,
		focusable: true,
		show: false,
	});

	win.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: true,
		// Keep Framelo a foreground application so macOS does not temporarily
		// remove its Dock icon while showing the countdown.
		skipTransformProcessType: true,
	});

	win.webContents.on("did-finish-load", () => {
		if (showWhenLoaded) presentCountdownWindow(win);
	});

	void loadRendererWindow(win, { windowType: "countdown" });

	return win;
}

/**
 * Covers every display with a transparent overlay for picking what to record.
 * Each overlay renders the `capture-picker` window and reports back over IPC.
 */
export function createCapturePickerWindows(onClosed: () => void): BrowserWindow[] {
	closeCapturePickerWindows();
	const cursorDisplayId = getScreen().getDisplayNearestPoint(
		getScreen().getCursorScreenPoint(),
	).id;
	capturePickers.windows = getScreen()
		.getAllDisplays()
		.map((display) => {
			const win = createAppWindow({
				...display.bounds,
				frame: false,
				transparent: true,
				resizable: false,
				movable: false,
				minimizable: false,
				maximizable: false,
				fullscreenable: false,
				alwaysOnTop: true,
				skipTaskbar: true,
				hasShadow: false,
				enableLargerThanScreen: true,
				show: false,
				backgroundColor: "#00000000",
				type: "panel",
			});
			// Above the menu bar and the HUD, on every Space and over full-screen apps.
			win.setAlwaysOnTop(true, "screen-saver");
			win.setVisibleOnAllWorkspaces(true, {
				visibleOnFullScreen: true,
				skipTransformProcessType: true,
			});
			win.setBounds(display.bounds);
			// The page paints the app's opaque background before React makes it
			// transparent, so the overlay stays hidden until the picker has painted.
			let shown = false;
			const show = () => {
				if (shown || win.isDestroyed()) return;
				shown = true;
				win.show();
				if (display.id === cursorDisplayId) {
					app.focus({ steal: true });
					win.focus();
				}
			};
			ipc.once("capture-picker-ready", show, win.webContents.ipc);
			win.webContents.once("did-finish-load", () => {
				setTimeout(show, CAPTURE_PICKER_READY_TIMEOUT_MS);
			});
			win.on("closed", () => {
				const wasOpen = capturePickers.windows.includes(win);
				capturePickers.windows = capturePickers.windows.filter(
					(candidate) => candidate !== win,
				);
				if (wasOpen) onClosed();
			});

			const query = { windowType: "capture-picker", displayId: String(display.id) };
			void loadRendererWindow(win, query);
			return win;
		});
	return capturePickers.windows;
}

export function closeCapturePickerWindows(): void {
	const windows = capturePickers.windows;
	capturePickers.windows = [];
	for (const win of windows) {
		if (!win.isDestroyed()) win.close();
	}
}

/** Whether a message came from one of the open picker overlays. */
export function isCapturePickerWebContents(contents: WebContents): boolean {
	return capturePickers.windows.some((win) => !win.isDestroyed() && win.webContents === contents);
}

/**
 * Outlines the area being recorded. The outline sits just outside the recorded
 * rectangle and belongs to Framelo, which recordings exclude, so it never shows
 * up in the video.
 */
export function showAreaRecordingBorder(area: {
	x: number;
	y: number;
	width: number;
	height: number;
}): void {
	hideAreaRecordingBorder();
	const outset = 3;
	const win = new BrowserWindow({
		x: Math.round(area.x) - outset,
		y: Math.round(area.y) - outset,
		width: Math.round(area.width) + outset * 2,
		height: Math.round(area.height) + outset * 2,
		frame: false,
		transparent: true,
		resizable: false,
		movable: false,
		focusable: false,
		skipTaskbar: true,
		hasShadow: false,
		enableLargerThanScreen: true,
		show: false,
		backgroundColor: "#00000000",
		type: "panel",
		webPreferences: { ...SECURE_WEB_PREFERENCES },
	});
	win.setIgnoreMouseEvents(true);
	win.setAlwaysOnTop(true, "screen-saver");
	win.setVisibleOnAllWorkspaces(true, {
		visibleOnFullScreen: true,
		skipTransformProcessType: true,
	});
	win.setContentProtection(true);
	areaRecordingBorder.hold(win);

	const html = `<!DOCTYPE html><html><head><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
div{position:fixed;inset:0;border:2px dashed rgba(255,255,255,.95);box-shadow:0 0 0 1px rgba(0,0,0,.45),inset 0 0 0 1px rgba(0,0,0,.45)}
</style></head><body><div></div></body></html>`;
	void win
		.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
		.then(() => {
			if (!win.isDestroyed()) win.showInactive();
		})
		.catch(() => {
			if (!win.isDestroyed()) win.close();
		});
}

export function hideAreaRecordingBorder(): void {
	const win = areaRecordingBorder.release();
	if (win && !win.isDestroyed()) win.close();
}
