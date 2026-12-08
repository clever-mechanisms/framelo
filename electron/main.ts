import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, nativeImage, shell } from "electron";
import { type GlobalHotkeyAction, resolveGlobalHotkeyDispatch } from "../src/lib/globalHotkeys";
import { setupApplicationMenu } from "./applicationMenu";
import { RECORDINGS_DIR } from "./appPaths";
import { isBenchExportLaunch, logBenchExportStart } from "./benchExportLaunch";
import { IS_E2E_RUN } from "./e2eGuard";
import { getHudOverlayWindow } from "./hudOverlayState";
import { setHudOverlayRecordingActive } from "./hudOverlayWindow";
import {
	cleanupAllExportStreams,
	cleanupNativeVideoExportSessions,
	registerIpcHandlers,
} from "./ipc/handlers";
import { installBackgroundAudioMixLifecycle } from "./ipc/recording/backgroundAudioMixLifecycle";
import { clearRecordingTrashUndo } from "./ipc/recording/library";
import { registerGlobalHotkeyHandlers } from "./ipc/register/globalHotkeys";
import { registerUpdateHandlers, sendUpdateToastToWindows } from "./ipc/register/updates";
import { registerWindowHandlers } from "./ipc/register/windows";
import { PROJECT_FILE_EXTENSIONS } from "./ipcCore/constants";
import * as ipc from "./ipcCore/typedIpc";
import {
	createWindow,
	focusOrCreateMainWindow,
	getMainWindow,
	getSourceSelectorWindow,
	getUpdateDialogWindow,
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

/** Dock, menu, recordings folder and (packaged) renderer server, before any window opens. */
async function prepareAppShell() {
	if (app.dock) {
		await app.dock.show();
	}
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
}

function handleRecordingStateChange(recording: boolean) {
	recordingActive = recording;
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

	registerIpcHandlers(
		openEditorWindow,
		openSourceSelectorWindow,
		getSourceSelectorWindow,
		handleRecordingStateChange,
	);
	installBackgroundAudioMixLifecycle();

	if (IS_BENCH_EXPORT || process.env.FRAMELO_DEV_OPEN_RECORDING_INPUT) {
		await openStartupEditor();
		return;
	}

	startInteractiveSession();
});
