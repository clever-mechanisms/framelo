/** IPC for the HUD overlay, window chrome, navigation between windows and the app menu. */
import type {
	AfterRecordingCardAction,
	AfterRecordingCardActionResult,
	AfterRecordingCardPayload,
} from "../../domain/afterRecording";
import type { HudOverlayBarLayoutState, HudOverlayDragDetails } from "../types";

export interface WindowsInvokeContract {
	"after-recording-card:set-collapsed": {
		args: [collapsed: boolean];
		result: { success: boolean };
	};
	// HUD overlay and windows
	"get-hud-overlay-bar-layout": { args: []; result: HudOverlayBarLayoutState };
	"get-editor-mode": { args: []; result: boolean };
	"get-hud-overlay-capture-protection": {
		args: [];
		result: { success: boolean; enabled: boolean };
	};
	"set-hud-overlay-capture-protection": {
		args: [enabled: boolean];
		result: { success: boolean; enabled: boolean };
	};
	"finish-recording-startup": { args: []; result: void };
	"get-window-chrome": { args: []; result: { trafficLightsVisible: boolean } };

	// Navigation
	"show-recording-permissions": { args: []; result: void };
	"show-recording-hud": { args: []; result: void };
	"show-project-dashboard": { args: []; result: void };
	"switch-to-editor": { args: []; result: void };
	"recording-finished": { args: []; result: { view: "editor" | "card" } };
	"after-recording-card:get": { args: []; result: AfterRecordingCardPayload | null };
	"after-recording-card:recording-ready": { args: [videoPath: string]; result: void };
	"after-recording-card:action": {
		args: [action: AfterRecordingCardAction];
		result: AfterRecordingCardActionResult;
	};
}

export interface WindowsSendContract {
	"after-recording-card:start-drag": [];
	"tray-recorder-ready": [];
	"tray-cursor-pause-changed": [paused: boolean];
	"hud-overlay-set-ignore-mouse": [ignore: boolean];
	"hud-overlay-set-source-selection-active": [active: boolean];
	"hud-overlay-drag": [
		phase: "start" | "move" | "end",
		screenX: number,
		screenY: number,
		details?: HudOverlayDragDetails,
	];
	/** A bar offset the renderer settled on (CSS drag or viewport clamp). */
	"hud-overlay-report-bar-offset": [x: number, y: number, epoch: number];
	"hud-overlay-hide": [];
	"hud-overlay-close": [];
	"hud-overlay-renderer-ready": [];
	"hud-overlay-set-webcam-preview-visible": [visible: boolean];
}

export interface WindowsSyncContract {
	"get-editor-startup-view": { args: []; result: "home" | "editor" };
}

export interface WindowsEventContract {
	"after-recording-card-gif-progress": [state: { cardId: number; progress: number }];
	"hud-overlay-bar-layout-changed": [layout: HudOverlayBarLayoutState];
	"hud-overlay-visibility-changed": [visible: boolean];
	"editor-mode-changed": [inEditor: boolean];
	"recording-permissions-requested": [];
	"after-recording-card-changed": [payload: AfterRecordingCardPayload];
	"menu-load-project": [];
	"menu-save-project": [];
	"menu-save-project-as": [];
	"menu-open-preferences": [];
	"window-chrome-changed": [chrome: { trafficLightsVisible: boolean }];
}
