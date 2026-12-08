import fs from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, desktopCapturer, session, shell, systemPreferences } from "electron";

/**
 * Test-only safety switch for the real-Electron e2e suite (tests/e2e). Inert unless the app is
 * launched with FRAMELO_E2E=1.
 *
 * An automated run must not touch the machine it runs on: no camera, microphone or screen
 * capture, no macOS permission prompts, no global shortcuts, no native capture helpers, nothing
 * opened outside the app and nothing moved to the user's Trash.
 */
export const IS_E2E_RUN = process.env.FRAMELO_E2E === "1";

const E2E_DISABLED = "disabled while FRAMELO_E2E=1";

/** Throws before a native capture helper (screen, cursor, window list) is resolved or built. */
export function assertNativeHelperAllowed(label: string): void {
	if (IS_E2E_RUN) {
		throw new Error(`${label} is ${E2E_DISABLED}`);
	}
}

/** Refuses to run an e2e launch against the user's real profile (no --user-data-dir). */
function assertTemporaryProfile(): void {
	const realProfile = path.join(app.getPath("appData"), app.getName());
	// A dev launch (VITE_DEV_SERVER_URL) switches userData to the real Framelo-dev profile.
	if (
		process.env.VITE_DEV_SERVER_URL ||
		path.resolve(app.getPath("userData")) === path.resolve(realProfile)
	) {
		console.error(`[e2e] Refusing to run against the real profile ${realProfile}`);
		process.exit(1);
	}
}

function patchMainProcessApis(): void {
	// Statuses stay readable (they never prompt); anything that could prompt or capture is stubbed.
	systemPreferences.askForMediaAccess = async () => false;
	const isTrusted = systemPreferences.isTrustedAccessibilityClient.bind(systemPreferences);
	systemPreferences.isTrustedAccessibilityClient = () => isTrusted(false);
	desktopCapturer.getSources = async () => [];
	shell.openExternal = async (url) => {
		console.log(`[e2e] openExternal(${url}) skipped`);
	};
	shell.openPath = async (target) => {
		console.log(`[e2e] openPath(${target}) skipped`);
		return "";
	};
	shell.showItemInFolder = (target) => {
		console.log(`[e2e] showItemInFolder(${target}) skipped`);
	};
	// Moves "trashed" files into the run's own profile instead of the user's Trash.
	shell.trashItem = async (target) => {
		const trashDir = path.join(app.getPath("userData"), "e2e-trash");
		await fs.mkdir(trashDir, { recursive: true });
		await fs.rename(target, path.join(trashDir, `${Date.now()}-${path.basename(target)}`));
	};
}

/**
 * Keeps an e2e run off the user's screen: no Dock icon, the app never activates or takes focus,
 * and every window is fully transparent. Windows still render (tests drive them over CDP, which
 * doesn't need OS input), so the suite can run while someone works at the machine.
 */
function keepRunInvisible(): void {
	app.setActivationPolicy("accessory");
	app.dock?.hide();
	app.focus = () => undefined;
	BrowserWindow.prototype.show = function show(this: BrowserWindow) {
		this.showInactive();
	};
	BrowserWindow.prototype.focus = () => undefined;
	BrowserWindow.prototype.moveTop = () => undefined;
	app.on("browser-window-created", (_event, window) => {
		window.setOpacity(0);
	});
}

/** Denies every media, device and display-capture request. Call once the app is ready. */
export function installE2eSessionGuards(): void {
	if (!IS_E2E_RUN) return;
	const { defaultSession } = session;
	defaultSession.setPermissionCheckHandler(() => false);
	defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) =>
		callback(false),
	);
	defaultSession.setDevicePermissionHandler(() => false);
	defaultSession.setDisplayMediaRequestHandler((_request, callback) => callback({}));
}

if (IS_E2E_RUN) {
	assertTemporaryProfile();
	patchMainProcessApis();
	keepRunInvisible();
	console.log("[e2e] FRAMELO_E2E=1: capture, prompts, global shortcuts and helpers are disabled");
}
