/**
 * IPC for a recording: the native capture session and its recovery, renderer-side file
 * streams and sidecars, cursor and keystroke telemetry, and the start countdown.
 */
import type { TrayRecorderCommand } from "../../domain/appShell";
import type { KeystrokeEvent } from "../../domain/keystrokes";
import type {
	AppSwitchTelemetryEvent,
	CursorTelemetryPoint,
	DirtyRectEnvelope,
	MicrophoneSidecarOptions,
	NativeCaptureDiagnostics,
	NativeMacRecordingOptions,
	RecordingSessionData,
	ScrollTelemetryEvent,
	SelectedSource,
} from "../types";
import type { Ok, OkOrError, OkWithMessage } from "./results";

type RecordingStopResult = {
	success: boolean;
	path?: string;
	message?: string;
	error?: string;
	/** Set when the capture helper recorded the webcam. */
	webcamPath?: string;
	webcamTimeOffsetMs?: number;
};

export interface RecordingInvokeContract {
	"start-native-screen-recording": {
		args: [source: SelectedSource, options?: NativeMacRecordingOptions];
		result: {
			success: boolean;
			path?: string;
			message?: string;
			error?: string;
			userNotified?: boolean;
			captureStartedAtMs?: number;
			microphoneFallbackRequired?: boolean;
			/** The capture helper records the webcam (macOS); the renderer must not. */
			nativeWebcam?: boolean;
		};
	};
	"stop-native-screen-recording": { args: []; result: RecordingStopResult };
	"recover-native-screen-recording": { args: []; result: RecordingStopResult };
	"discard-native-screen-recording": { args: []; result: OkOrError };
	"list-unfinished-recordings": {
		args: [];
		result: {
			success: boolean;
			recordings: Array<{
				videoPath: string;
				startedAt: number;
				bytes: number;
				recoverable: boolean;
			}>;
			error?: string;
		};
	};
	"recover-unfinished-recording": {
		args: [videoPath: string];
		result: { success: boolean; path?: string; error?: string };
	};
	"discard-unfinished-recording": { args: [videoPath: string]; result: OkOrError };
	"confirm-keep-interrupted-recording": { args: []; result: boolean };
	"get-last-native-capture-diagnostics": {
		args: [];
		result: { success: boolean; diagnostics?: NativeCaptureDiagnostics | null };
	};
	"pause-native-screen-recording": { args: []; result: OkWithMessage };
	"resume-native-screen-recording": { args: []; result: OkWithMessage };
	"pause-cursor-capture": { args: [pausedAtMs?: number]; result: OkWithMessage };
	"resume-cursor-capture": { args: [resumedAtMs?: number]; result: OkWithMessage };
	"store-recorded-video": {
		args: [videoData: ArrayBuffer, fileName: string];
		result: { success: boolean; path?: string; message?: string };
	};
	"open-recording-file-stream": {
		args: [fileName: string];
		result: { success: boolean; streamId?: string; error?: string };
	};
	"append-recording-file-stream": {
		args: [streamId: string, chunk: ArrayBuffer];
		result: OkOrError;
	};
	"close-recording-file-stream": {
		args: [streamId: string, fileName: string];
		result: { success: boolean; path?: string; message?: string };
	};
	"discard-recording-file-stream": { args: [streamId: string]; result: OkOrError };
	"store-microphone-sidecar": {
		args: [audioData: ArrayBuffer, videoPath: string, options?: MicrophoneSidecarOptions];
		result: { success: boolean; path?: string; error?: string };
	};
	"set-recording-state": { args: [recording: boolean, startedAtMs?: number]; result: void };
	"get-cursor-telemetry": {
		args: [videoPath?: string];
		result: {
			success: boolean;
			samples: CursorTelemetryPoint[];
			scrollEvents?: ScrollTelemetryEvent[];
			appSwitches?: AppSwitchTelemetryEvent[];
			dirtyRects?: DirtyRectEnvelope[];
			message?: string;
			error?: string;
		};
	};
	"set-cursor-telemetry": {
		args: [videoPath: string | undefined, samples: CursorTelemetryPoint[]];
		result: {
			success: boolean;
			samples: CursorTelemetryPoint[];
			message?: string;
			error?: string;
		};
	};
	"get-keystroke-telemetry": {
		args: [videoPath?: string];
		result: { success: boolean; events: KeystrokeEvent[]; message?: string; error?: string };
	};

	// Countdown before a recording starts
	"start-countdown": {
		args: [seconds: number];
		result: { success: boolean; cancelled?: boolean };
	};
	"cancel-countdown": { args: []; result: Ok };
	"get-active-countdown": { args: []; result: { success: boolean; seconds: number | null } };
}

export interface RecordingEventContract {
	"tray-recorder-command": [command: TrayRecorderCommand];
	"recording-state-changed": [state: { recording: boolean; sourceName: string }];
	"recording-interrupted": [state: { reason: string; message: string }];
	"recording-session-changed": [session: RecordingSessionData | null];
	"countdown-tick": [seconds: number];
}
