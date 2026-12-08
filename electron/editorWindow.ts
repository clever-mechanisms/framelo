import { type BrowserWindow, nativeTheme } from "electron";
import { readAppSetting } from "./appSettingsStore";
import {
	createAppWindow,
	getScreen,
	loadRendererWindow,
	RENDERER_INDEX_HTML,
	VITE_DEV_SERVER_URL,
} from "./appWindow";
import { benchExportEditorQuery } from "./benchExportLaunch";
import { resolveEditorWindowBackgroundColor } from "./editorWindowTheme";
import { trackEditorWindow } from "./hudEditorModeState";
import * as ipc from "./ipcCore/typedIpc";
import { getPackagedRendererBaseUrl } from "./rendererServer";

function getEditorWindowQuery(): Record<string, string> {
	const query: Record<string, string> = {
		windowType: "editor",
	};

	if (process.env.FRAMELO_DEV_OPEN_RECORDING_INPUT) {
		query.devOpenInput = process.env.FRAMELO_DEV_OPEN_RECORDING_INPUT;
	}
	if (process.env.FRAMELO_DEV_OPEN_RECORDING_WEBCAM) {
		query.devOpenWebcam = process.env.FRAMELO_DEV_OPEN_RECORDING_WEBCAM;
	}

	return { ...query, ...benchExportEditorQuery() };
}

function loadPackagedEditorWindow(win: BrowserWindow) {
	const query = getEditorWindowQuery();
	const queryString = new URLSearchParams(query).toString();
	const packagedRendererBaseUrl = getPackagedRendererBaseUrl();
	const webContents = win.webContents;

	const loadFromFile = () => {
		if (win.isDestroyed()) {
			return;
		}

		console.log("[editor-window] load-file", RENDERER_INDEX_HTML);
		void win.loadFile(RENDERER_INDEX_HTML, { query });
	};

	if (!packagedRendererBaseUrl) {
		loadFromFile();
		return;
	}

	const targetUrl = `${packagedRendererBaseUrl}/?${queryString}`;
	let settled = false;
	let timeoutId: NodeJS.Timeout | null = setTimeout(() => {
		fallbackToFile("load-timeout");
	}, 5000);

	const clearTimeoutIfNeeded = () => {
		if (timeoutId) {
			clearTimeout(timeoutId);
			timeoutId = null;
		}
	};

	const detachLoadListeners = () => {
		clearTimeoutIfNeeded();
		if (webContents.isDestroyed()) {
			return;
		}

		webContents.removeListener("did-fail-load", handleDidFailLoad);
		webContents.removeListener("did-finish-load", handleDidFinishLoad);
	};

	const fallbackToFile = (reason: string, details?: Record<string, unknown>) => {
		if (settled || win.isDestroyed()) {
			return;
		}

		settled = true;
		detachLoadListeners();
		console.warn("[editor-window] packaged renderer URL failed, falling back to file", {
			reason,
			targetUrl,
			...details,
		});
		loadFromFile();
	};

	const handleDidFailLoad = (
		_event: Electron.Event,
		errorCode: number,
		errorDescription: string,
		validatedURL: string,
		isMainFrame: boolean,
	) => {
		if (!isMainFrame || validatedURL !== targetUrl) {
			return;
		}

		fallbackToFile("did-fail-load", {
			errorCode,
			errorDescription,
			validatedURL,
		});
	};

	const handleDidFinishLoad = () => {
		if (webContents.getURL() !== targetUrl) {
			return;
		}

		settled = true;
		detachLoadListeners();
	};

	webContents.on("did-fail-load", handleDidFailLoad);
	webContents.on("did-finish-load", handleDidFinishLoad);
	win.once("closed", clearTimeoutIfNeeded);

	console.log("[editor-window] load-url", targetUrl);
	void win.loadURL(targetUrl).catch((error) => {
		fallbackToFile("load-url-rejected", {
			error: error instanceof Error ? error.message : String(error),
		});
	});
}

function getEditorWindowBackgroundColor(): string {
	let themePreference: unknown = null;
	try {
		themePreference = readAppSetting("framelo.theme");
	} catch {
		// Fall back to the system theme when the settings store is unreadable.
	}
	return resolveEditorWindowBackgroundColor(themePreference, nativeTheme.shouldUseDarkColors);
}

export function createEditorWindow(): BrowserWindow {
	const perfStart = Date.now();
	console.log("[PERF:MAIN] createEditorWindow: STARTED");
	const { workAreaSize } = getScreen().getPrimaryDisplay();

	const win = createAppWindow(
		{
			width: Math.round(workAreaSize.width * 0.85),
			height: Math.round(workAreaSize.height * 0.85),
			minWidth: 800,
			minHeight: 600,
			titleBarStyle: "hiddenInset",
			trafficLightPosition: { x: 16, y: 20 },
			transparent: false,
			resizable: true,
			alwaysOnTop: false,
			skipTaskbar: false,
			title: "Framelo",
			show: false,
			// Same color as the editor page, so the window never flashes black between
			// show and the renderer's first paint.
			backgroundColor: getEditorWindowBackgroundColor(),
		},
		{ webSecurity: false, backgroundThrottling: false },
	);

	trackEditorWindow(win);

	const publishWindowChrome = () => {
		if (!win.isDestroyed())
			ipc.send(win.webContents, "window-chrome-changed", {
				trafficLightsVisible: !win.isFullScreen() && !win.isSimpleFullScreen(),
			});
	};
	win.on("enter-full-screen", publishWindowChrome);
	win.on("leave-full-screen", publishWindowChrome);
	win.on("resize", publishWindowChrome);
	win.webContents.on("did-finish-load", publishWindowChrome);

	win.once("ready-to-show", () => {
		console.log(`[PERF:MAIN] Editor Window: ready-to-show in ${Date.now() - perfStart}ms`);
		win.show();
	});

	win.webContents.on("did-finish-load", () => {
		console.log(`[PERF:MAIN] Editor Window: did-finish-load in ${Date.now() - perfStart}ms`);
		// Fallback in case `ready-to-show` does not fire.
		if (!win.isDestroyed() && !win.isVisible()) {
			console.log("[editor-window] forcing show after did-finish-load");
			win.show();
		}
	});

	win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
		console.error("[editor-window] did-fail-load", {
			errorCode,
			errorDescription,
			validatedURL,
		});
	});

	win.webContents.on("render-process-gone", (_event, details) => {
		console.error("[editor-window] render-process-gone", details);
	});

	win.on("show", () => {
		console.log("[editor-window] show");
	});

	win.on("focus", () => {
		console.log("[editor-window] focus");
	});

	if (VITE_DEV_SERVER_URL) {
		void loadRendererWindow(win, getEditorWindowQuery());
	} else {
		loadPackagedEditorWindow(win);
	}

	return win;
}
