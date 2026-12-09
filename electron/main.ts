import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, nativeImage, screen, shell, type WebContents } from "electron";
import type { AppShellPreferences, TrayRecorderCommand } from "../shared/domain/appShell";
import { type GlobalHotkeyAction, resolveGlobalHotkeyDispatch } from "../src/lib/globalHotkeys";
import { setupApplicationMenu } from "./applicationMenu";
import { RECORDINGS_DIR } from "./appPaths";
import { isBenchExportLaunch, logBenchExportStart } from "./benchExportLaunch";
import { getAppShellPreferences, observeDockVisibility } from "./dockVisibility";
import { IS_E2E_RUN } from "./e2eGuard";
import { setHudRecordingPreparationActive } from "./hudEditorModeState";
import { getHudOverlayWindow } from "./hudOverlayState";
import { createHudOverlayWindow, setHudOverlayRecordingActive } from "./hudOverlayWindow";
import { cursorCaptureSession } from "./ipc/cursor/captureSession";
import {
	cleanupAllExportStreams,
	cleanupNativeVideoExportSessions,
	registerIpcHandlers,
} from "./ipc/handlers";
import { rememberApprovedLocalReadPath } from "./ipc/project/manager";
import { resolveRecordingSession } from "./ipc/project/session";
import { installBackgroundAudioMixLifecycle } from "./ipc/recording/backgroundAudioMixLifecycle";
import {
	getValidatedLastCaptureArea,
	notifyLastCaptureAreaChanged,
	onLastCaptureAreaChanged,
	selectLastCaptureArea,
} from "./ipc/recording/lastArea";
import { clearRecordingTrashUndo, listRecordings } from "./ipc/recording/library";
import { nativeCaptureSession } from "./ipc/recording/nativeCaptureSession";
import { createScreenSource } from "./ipc/register/capturePicker";
import { registerGlobalHotkeyHandlers } from "./ipc/register/globalHotkeys";
import { broadcastSelectedSourceChange } from "./ipc/register/sources";
import { registerUpdateHandlers, sendUpdateToastToWindows } from "./ipc/register/updates";
import { registerWindowHandlers } from "./ipc/register/windows";
import { PROJECT_FILE_EXTENSIONS } from "./ipcCore/constants";
import {
	setCurrentProjectPath,
	setCurrentRecordingSession,
	setCurrentVideoPath,
	setSelectedSource,
} from "./ipcCore/state";
import * as ipc from "./ipcCore/typedIpc";
import {
	createWindow,
	focusOrCreateMainWindow,
	getExistingEditorWindow,
	getMainWindow,
	getSourceSelectorWindow,
	getUpdateDialogWindow,
	hasEditorUnsavedChanges,
	isEditorWindow,
	openEditorWindow,
	openSourceSelectorWindow,
	restoreWindowSafely,
} from "./mainWindows";
import { registerMediaProtocolHandler, registerMediaProtocolScheme } from "./mediaProtocol";
import { hardenWebContentsNavigation, shouldHardenWebContentsType } from "./navigationPolicy";
import { findProjectFileArg } from "./projectFileOpen";
import { ensurePackagedRendererServer } from "./rendererServer";
import {
	installDisplayMediaRequestHandler,
	installSessionPermissionHandlers,
} from "./sessionPermissions";
import { createSystemProjectOpenQueue } from "./systemProjectOpen";
import { createTrayController } from "./tray";
import { getCurrentUpdateToastPayload, previewUpdateToast, setupAutoUpdates } from "./updater";

const electronMainDir = path.dirname(fileURLToPath(import.meta.url));
const IS_BENCH_EXPORT = isBenchExportLaunch();

function ignoreBrokenConsolePipe(stream: NodeJS.WritableStream | undefined) {
	stream?.on("error", (error: NodeJS.ErrnoException) => {
		if (error.code === "EPIPE" || error.code === "EIO") {
			return;
		}
		throw error;
	});
}

ignoreBrokenConsolePipe(process.stdout);
ignoreBrokenConsolePipe(process.stderr);
registerWindowHandlers();
registerUpdateHandlers();

app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("enable-unsafe-webgpu");
app.commandLine.appendSwitch("enable-gpu-rasterization");
registerMediaProtocolScheme();

app.on("web-contents-created", (_event, contents) => {
	if (!shouldHardenWebContentsType(contents.getType())) {
		return;
	}

	hardenWebContentsNavigation(contents, (url) => shell.openExternal(url));
});

app.commandLine.appendSwitch("use-angle", "metal");
app.commandLine.appendSwitch("disable-features", "MacCatapLoopbackAudioForScreenShare");

async function ensureRecordingsDir() {
	try {
		await fs.mkdir(RECORDINGS_DIR, { recursive: true });
		console.log("RECORDINGS_DIR:", RECORDINGS_DIR);
		console.log("User Data Path:", app.getPath("userData"));
	} catch (error) {
		console.error("Failed to create recordings directory:", error);
	}
}

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(electronMainDir, "..");

// Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
export const MAIN_DIST = path.join(process.env.APP_ROOT, "dist-electron");
export const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");
const IS_DEV = Boolean(VITE_DEV_SERVER_URL);

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
	? path.join(process.env.APP_ROOT, "public")
	: RENDERER_DIST;

let recordingActive = false;
let disposeGlobalHotkeys: (() => void) | null = null;
const shouldEnforceSingleInstanceLock = !IS_DEV;
const hasSingleInstanceLock = shouldEnforceSingleInstanceLock
	? app.requestSingleInstanceLock()
	: true;

if (!hasSingleInstanceLock) {
	app.quit();
}

// Project files opened from Finder or a command line wait here until the IPC handlers that load
// them are registered.
const projectFileOpenQueue = createSystemProjectOpenQueue(() => recordingActive);

// macOS delivers double-clicked files here, including the one that launched the app.
app.on("open-file", (event, filePath) => {
	event.preventDefault();
	void projectFileOpenQueue.request(filePath);
});

// A project passed on the command line (`Framelo demo.frame`, or a legacy `demo.framelo`).
const startupProjectFile = findProjectFileArg(process.argv, PROJECT_FILE_EXTENSIONS);
if (hasSingleInstanceLock && startupProjectFile) {
	void projectFileOpenQueue.request(startupProjectFile);
}

/** Runs a system-wide recording shortcut in the recorder bar, the same as its buttons. */
function handleGlobalHotkey(action: GlobalHotkeyAction) {
	const hud = getHudOverlayWindow();
	const dispatch = resolveGlobalHotkeyDispatch(action, {
		hudExists: Boolean(hud),
		hudVisible: hud?.isVisible() ?? false,
		recording: recordingActive,
	});
	if (dispatch === "ignore") return;
	if (dispatch === "show" || !hud) {
		// No recorder bar, e.g. the editor is open after a recording: bring Framelo forward like
		// clicking its Dock icon. Starting from here would skip the editor's save-before-record flow.
		focusOrCreateMainWindow();
		return;
	}
	if (dispatch === "showAndSend") {
		// Don't take focus from the app the user is about to record.
		hud.showInactive();
		hud.moveTop();
	}
	ipc.send(hud.webContents, "global-hotkey", action);
}

function getPublicAssetPath(filename: string) {
	return path.join(process.env.VITE_PUBLIC || RENDERER_DIST, filename);
}

function getAppImage(filename: string) {
	return nativeImage.createFromPath(getPublicAssetPath(filename));
}

function syncDockIcon() {
	// The branded dev bundle already carries the icon; setting it at runtime makes the Dock flip at quit.
	if (!app.dock || process.env.FRAMELO_DEV_BUNDLE === "1") {
		return;
	}

	const dockIcon = getAppImage("app-icons/framelomac-512.png");
	if (!dockIcon.isEmpty()) {
		app.dock.setIcon(dockIcon);
	}
}

// On macOS, applications and their menu bar stay active until the user quits
// explicitly with Cmd + Q.
app.on("before-quit", () => {
	void clearRecordingTrashUndo().catch((error) =>
		console.warn("Could not clear recording undo cache", error),
	);
	cleanupNativeVideoExportSessions();
	void cleanupAllExportStreams();
});

app.on("will-quit", () => {
	for (const dispose of shellCleanup) dispose();
	tray.dispose();
	dock?.dispose();
	disposeGlobalHotkeys?.();
	disposeGlobalHotkeys = null;
});

app.on("window-all-closed", () => {
	if (IS_BENCH_EXPORT) {
		app.quit();
	}
});

app.on("activate", () => {
	if (getHudOverlayWindow()?.isVisible()) return;
	// A project opened from Finder brings up the editor itself.
	if (projectFileOpenQueue.isBusy()) return;
	// On OS X it's common to re-create a window in the app when the
	// dock icon is clicked and there are no other windows open.
	focusOrCreateMainWindow();
});

app.on("second-instance", (_event, commandLine, workingDirectory) => {
	const projectPath = findProjectFileArg(commandLine, PROJECT_FILE_EXTENSIONS, workingDirectory);
	if (projectPath) {
		void projectFileOpenQueue.request(projectPath);
		return;
	}
	focusOrCreateMainWindow();
});

let dock: ReturnType<typeof observeDockVisibility> | undefined;
let openDashboard: (() => void) | undefined;
const readyHuds = new WeakSet<WebContents>();
const pendingTrayCommands = new WeakMap<WebContents, TrayRecorderCommand>();
const shellCleanup: Array<() => void> = [];

function sendEditorAction(action: "menu-open-preferences" | "menu-load-project") {
	if (recordingActive) return;
	openDashboard?.();
	const win = openEditorWindow();
	const send = () => {
		if (!win.isDestroyed()) ipc.send(win.webContents, action);
	};
	if (win.webContents.isLoadingMainFrame()) win.webContents.once("did-finish-load", send);
	else send();
}

async function saveBeforeChangingRecording() {
	const editor = getExistingEditorWindow();
	if (!editor || !hasEditorUnsavedChanges()) return true;
	const request = -Date.now();
	return new Promise<boolean>((resolve) => {
		const finish = (saved: boolean) => {
			unsubscribe();
			clearTimeout(timer);
			resolve(saved);
		};
		const unsubscribe = ipc.on("save-before-close-done", (event, saved, id) => {
			if (event.sender === editor.webContents && id === request) finish(saved);
		});
		const timer = setTimeout(() => finish(false), 30_000);
		ipc.send(editor.webContents, "request-save-before-close", request);
	});
}

async function openRecent(videoPath: string) {
	if (recordingActive) return;
	const session = (await resolveRecordingSession(videoPath)) ?? { videoPath };
	await rememberApprovedLocalReadPath(session.videoPath);
	await rememberApprovedLocalReadPath(session.webcamPath ?? null);
	if (recordingActive || !(await saveBeforeChangingRecording()) || recordingActive) return;
	const existing = getExistingEditorWindow();
	setCurrentVideoPath(videoPath);
	setCurrentRecordingSession(session);
	setCurrentProjectPath(null);
	const editor = openEditorWindow();
	if (editor === existing) editor.reload();
}

async function selectTrayRecordingSource(kind: TrayRecorderCommand["kind"]) {
	if (recordingActive || !(await saveBeforeChangingRecording())) return false;
	if (kind === "record-display") {
		const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
		const source = await createScreenSource(display.id);
		if (!source || recordingActive) return false;
		setSelectedSource(source);
		broadcastSelectedSourceChange();
	}
	return kind !== "record-last-area" || selectLastCaptureArea().success;
}

async function dispatchTrayCommand(kind: TrayRecorderCommand["kind"]) {
	let hud = getHudOverlayWindow();
	if (kind.startsWith("record-")) {
		if (!(await selectTrayRecordingSource(kind))) return;
		setHudRecordingPreparationActive(true);
		hud ??= createHudOverlayWindow();
		if (hud.webContents.isCrashed()) {
			readyHuds.delete(hud.webContents);
			hud.reload();
		}
		if (hud.isMinimized()) hud.restore();
		hud.showInactive();
	} else if (!hud || hud.webContents.isCrashed()) {
		if (kind === "pause" || kind === "resume") {
			const paused = kind === "pause";
			if ((await nativeCaptureSession.setPaused(paused)).success) tray.setPaused(paused);
		}
		return;
	}
	if (readyHuds.has(hud.webContents))
		ipc.send(hud.webContents, "tray-recorder-command", { kind });
	else pendingTrayCommands.set(hud.webContents, { kind });
}

const tray = createTrayController({
	command: (kind) => {
		void dispatchTrayCommand(kind).catch(console.warn);
	},
	listRecent: async () => (await listRecordings(false)).slice(0, 5).map((entry) => entry.path),
	lastArea: getValidatedLastCaptureArea,
	openRecent: (file) => {
		void openRecent(file).catch(console.warn);
	},
	openLibrary: () => sendEditorAction("menu-load-project"),
	openPreferences: () => sendEditorAction("menu-open-preferences"),
	quit: () => app.quit(),
});

function applyShell(prefs: AppShellPreferences) {
	if (!dock) return;
	tray.setEnabled(prefs.menuBarIconEnabled);
	dock.update(prefs);
}

function installMacShell() {
	if (process.platform !== "darwin" || IS_BENCH_EXPORT || IS_E2E_RUN) return;
	const prefs = getAppShellPreferences();
	dock = observeDockVisibility(
		(win) =>
			isEditorWindow(win) ||
			win === getSourceSelectorWindow() ||
			win.webContents.getURL().includes("windowType=update-toast"),
		prefs,
	);
	applyShell(prefs);
	shellCleanup.push(onLastCaptureAreaChanged(tray.updateMenu));
	screen.on("display-added", notifyLastCaptureAreaChanged);
	screen.on("display-removed", notifyLastCaptureAreaChanged);
	screen.on("display-metrics-changed", notifyLastCaptureAreaChanged);
	shellCleanup.push(() => {
		screen.off("display-added", notifyLastCaptureAreaChanged);
		screen.off("display-removed", notifyLastCaptureAreaChanged);
		screen.off("display-metrics-changed", notifyLastCaptureAreaChanged);
	});
	shellCleanup.push(
		ipc.on("tray-cursor-pause-changed", (event, paused) => {
			if (event.sender === getHudOverlayWindow()?.webContents) tray.setPaused(paused);
		}),
	);
	shellCleanup.push(
		ipc.on("tray-recorder-ready", ({ sender }) => {
			if (sender !== getHudOverlayWindow()?.webContents) return;
			if (!readyHuds.has(sender))
				sender.once("did-start-loading", () => readyHuds.delete(sender));
			readyHuds.add(sender);
			const pending = pendingTrayCommands.get(sender);
			if (pending) ipc.send(sender, "tray-recorder-command", pending);
			pendingTrayCommands.delete(sender);
		}),
	);
}

/** Dock, menu, recordings folder and (packaged) renderer server, before any window opens. */
async function prepareAppShell() {
	syncDockIcon();
	setupApplicationMenu();
	await Promise.all([
		ensureRecordingsDir(),
		VITE_DEV_SERVER_URL
			? Promise.resolve()
			: ensurePackagedRendererServer(RENDERER_DIST).catch((error) => {
					console.warn(
						"[renderer-server] Failed to start packaged renderer server:",
						error,
					);
				}),
	]);
	installMacShell();
}

function handleRecordingStateChange(recording: boolean) {
	recordingActive = recording;
	tray.setRecordingState({
		recording,
		paused: false,
		startedAtMs: cursorCaptureSession.startTimeMs,
	});
	setHudOverlayRecordingActive(recording);
	if (!recording) {
		restoreWindowSafely(getMainWindow());
	}
}

/** Bench exports and dev-opened recordings go straight to the editor. */
async function openStartupEditor() {
	if (IS_BENCH_EXPORT) {
		await logBenchExportStart();
	} else {
		console.log(
			`[dev-open-recording] Starting editor for ${process.env.FRAMELO_DEV_OPEN_RECORDING_INPUT}`,
		);
	}
	openEditorWindow();
}

/** The HUD (unless a project is opening), global shortcuts, queued projects and updates. */
function startInteractiveSession() {
	// A project double-clicked to launch the app opens straight into the editor.
	if (!projectFileOpenQueue.hasPending()) {
		createWindow();
	}
	if (!IS_E2E_RUN) disposeGlobalHotkeys = registerGlobalHotkeyHandlers(handleGlobalHotkey);
	void projectFileOpenQueue.markReady();
	setupAutoUpdates(getUpdateDialogWindow, sendUpdateToastToWindows);
	if (IS_DEV && process.env.FRAMELO_DEV_PREVIEW_UPDATE === "1") {
		setTimeout(() => {
			previewUpdateToast(sendUpdateToastToWindows);
		}, 750);
	}

	installDisplayMediaRequestHandler();

	const currentToastPayload = getCurrentUpdateToastPayload();
	if (currentToastPayload) {
		sendUpdateToastToWindows("update-toast-state", currentToastPayload);
	}
}

// Register all IPC handlers when app is ready
app.whenReady().then(async () => {
	registerMediaProtocolHandler();
	installSessionPermissionHandlers();
	await prepareAppShell();

	openDashboard = registerIpcHandlers(
		openEditorWindow,
		openSourceSelectorWindow,
		getSourceSelectorWindow,
		handleRecordingStateChange,
		{ apply: applyShell, paused: tray.setPaused, refreshRecent: tray.refreshRecent },
	);
	installBackgroundAudioMixLifecycle();

	if (IS_BENCH_EXPORT || process.env.FRAMELO_DEV_OPEN_RECORDING_INPUT) {
		await openStartupEditor();
		return;
	}

	startInteractiveSession();
});
