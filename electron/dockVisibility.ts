import { app, BrowserWindow } from "electron";
import {
	type AppShellPreferences,
	HIDE_DOCK_WHEN_IDLE_SETTING,
	MENU_BAR_ICON_SETTING,
} from "../shared/domain/appShell";
import { readAppSettingsStore, writeAppSettingsStore } from "./appSettingsStore";

export function shouldShowDockIcon({
	menuBarIconEnabled,
	hideDockWhenIdle,
	hasVisibleAppWindow,
}: Omit<AppShellPreferences, "launchAtLogin"> & { hasVisibleAppWindow: boolean }) {
	return !menuBarIconEnabled || !hideDockWhenIdle || hasVisibleAppWindow;
}

function launchAtLogin() {
	try {
		return app.getLoginItemSettings().openAtLogin;
	} catch {
		return false;
	}
}

export function getAppShellPreferences() {
	const settings = readAppSettingsStore();
	return {
		success: true as const,
		menuBarIconEnabled: settings[MENU_BAR_ICON_SETTING] !== false,
		hideDockWhenIdle: settings[HIDE_DOCK_WHEN_IDLE_SETTING] === true,
		launchAtLogin: launchAtLogin(),
	};
}

export function setAppShellPreferences(patch: Partial<AppShellPreferences>) {
	const settings = readAppSettingsStore();
	if (typeof patch.menuBarIconEnabled === "boolean")
		settings[MENU_BAR_ICON_SETTING] = patch.menuBarIconEnabled;
	if (typeof patch.hideDockWhenIdle === "boolean")
		settings[HIDE_DOCK_WHEN_IDLE_SETTING] = patch.hideDockWhenIdle;
	if (typeof patch.launchAtLogin === "boolean")
		app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin });
	writeAppSettingsStore(settings);
	return getAppShellPreferences();
}

export function observeDockVisibility(
	isFullWindow: (win: BrowserWindow) => boolean,
	initial: AppShellPreferences,
) {
	let prefs = initial;
	let visible: boolean | undefined;
	const watched = new Map<BrowserWindow, () => void>();
	const sheets = new Set<BrowserWindow>();
	const reconcile = () => {
		const hasVisibleAppWindow =
			sheets.size > 0 ||
			BrowserWindow.getAllWindows().some(
				(win) =>
					!win.isDestroyed() &&
					(win.isVisible() || win.isMinimized?.()) &&
					isFullWindow(win),
			);
		const next = shouldShowDockIcon({ ...prefs, hasVisibleAppWindow });
		if (next === visible || !app.dock) return;
		visible = next;
		if (next)
			void app.dock
				.show()
				.then(() => {
					if (visible === false) app.dock?.hide();
				})
				.catch((error) => {
					if (visible === true) visible = undefined;
					console.warn("Could not show the Dock icon", error);
				});
		else app.dock.hide();
	};
	const watch = (win: BrowserWindow) => {
		const beginSheet = () => {
			sheets.add(win);
			reconcile();
		};
		const endSheet = () => {
			sheets.delete(win);
			reconcile();
		};
		const closed = () => {
			watched.delete(win);
			endSheet();
		};
		win.on("show", reconcile);
		win.on("hide", reconcile);
		win.on("minimize", reconcile);
		win.on("restore", reconcile);
		win.on("sheet-begin", beginSheet);
		win.on("sheet-end", endSheet);
		win.once("closed", closed);
		watched.set(win, () => {
			win.off("show", reconcile);
			win.off("hide", reconcile);
			win.off("minimize", reconcile);
			win.off("restore", reconcile);
			win.off("sheet-begin", beginSheet);
			win.off("sheet-end", endSheet);
			win.off("closed", closed);
		});
		reconcile();
	};
	const onCreated = (_event: Electron.Event, win: BrowserWindow) => watch(win);
	for (const win of BrowserWindow.getAllWindows()) watch(win);
	app.on("browser-window-created", onCreated);
	reconcile();
	return {
		update(next: AppShellPreferences) {
			prefs = next;
			reconcile();
		},
		dispose() {
			app.off("browser-window-created", onCreated);
			for (const unwatch of watched.values()) unwatch();
			sheets.clear();
			watched.clear();
		},
	};
}
