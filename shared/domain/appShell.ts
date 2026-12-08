export const MENU_BAR_ICON_SETTING = "framelo.app.menu-bar-icon";
export const HIDE_DOCK_WHEN_IDLE_SETTING = "framelo.app.hide-dock-when-idle";
export const REMEMBER_LAST_AREA_SETTING = "framelo.recording.remember-last-area";
export const LAST_CAPTURE_AREA_SETTING = "framelo.recording.last-area";

export type AppShellPreferences = {
	menuBarIconEnabled: boolean;
	hideDockWhenIdle: boolean;
	launchAtLogin: boolean;
};

export type SavedCaptureArea = {
	displayId: number;
	x: number;
	y: number;
	width: number;
	height: number;
};

export type TrayRecorderCommand = {
	kind:
		| "record-display"
		| "record-window"
		| "record-area"
		| "record-last-area"
		| "pause"
		| "resume"
		| "stop";
};
