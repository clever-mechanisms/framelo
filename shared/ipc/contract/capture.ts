/** IPC for choosing what to record: desktop sources, the source selector and the capture picker. */
import type { SavedCaptureArea } from "../../domain/appShell";
import type {
	CaptureArea,
	CapturePick,
	CapturePickerWindow,
	ProcessedDesktopSource,
	SelectedSource,
} from "../types";

export interface CaptureInvokeContract {
	"get-last-capture-area": { args: []; result: SavedCaptureArea | null };
	"select-last-capture-area": {
		args: [];
		result: { success: true; source: SelectedSource } | { success: false; message: string };
	};
	"get-sources": { args: [opts: Electron.SourcesOptions]; result: ProcessedDesktopSource[] };
	"open-source-selector": { args: []; result: void };
	"select-source": { args: [source: ProcessedDesktopSource]; result: SelectedSource | null };
	"get-selected-source": { args: []; result: SelectedSource | null };
	"pick-capture-target": {
		args: [];
		result: {
			success: boolean;
			canceled?: boolean;
			record?: boolean;
			source?: SelectedSource;
			message?: string;
		};
	};
	"complete-capture-pick": { args: [pick: CapturePick | null]; result: void };
	"get-capture-picker-context": {
		args: [displayId: number];
		result: {
			displayBounds: CaptureArea | null;
			lastArea: CaptureArea | null;
			/** On-screen windows on this display, front to back. */
			windows: CapturePickerWindow[];
			cursor: { x: number; y: number } | null;
		};
	};
}

export interface CaptureSendContract {
	"capture-picker-ready": [];
}

export interface CaptureEventContract {
	"last-capture-area-changed": [area: SavedCaptureArea | null];
	"selected-source-changed": [source: SelectedSource | null];
}
