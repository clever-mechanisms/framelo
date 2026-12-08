import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

const electronDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

const APP_ROOT = path.join(electronDir, "..");
export const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
const RENDERER_DIST = path.join(APP_ROOT, "dist");
export const RENDERER_INDEX_HTML = path.join(RENDERER_DIST, "index.html");

/** Every Framelo window keeps Node out of the renderer and isolates the preload's context. */
export const SECURE_WEB_PREFERENCES = { nodeIntegration: false, contextIsolation: true } as const;

/** The per-window web preferences a window may relax on top of the secure defaults. */
type AppWindowWebPreferences = Pick<
	Electron.WebPreferences,
	"webSecurity" | "backgroundThrottling"
>;

/**
 * A renderer window with the shared preload and the secure defaults. The secure fields are
 * applied last so `webPreferences` can never turn them off.
 */
export function createAppWindow(
	options: Omit<Electron.BrowserWindowConstructorOptions, "webPreferences">,
	webPreferences: AppWindowWebPreferences = {},
): BrowserWindow {
	return new BrowserWindow({
		...options,
		webPreferences: {
			...webPreferences,
			preload: path.join(electronDir, "preload.mjs"),
			...SECURE_WEB_PREFERENCES,
		},
	});
}

/** Loads the renderer for `query` from the Vite dev server, or from the built files. */
export function loadRendererWindow(win: BrowserWindow, query: Record<string, string>) {
	if (VITE_DEV_SERVER_URL) {
		return win.loadURL(`${VITE_DEV_SERVER_URL}?${new URLSearchParams(query).toString()}`);
	}
	return win.loadFile(RENDERER_INDEX_HTML, { query });
}

export function getScreen() {
	if (!app.isReady()) {
		throw new Error(
			"getScreen() called before app is ready. Ensure all screen access happens after app.whenReady().",
		);
	}
	return nodeRequire("electron").screen as typeof import("electron").screen;
}
