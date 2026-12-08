import type { CapturePick } from "../../shared/ipc/types";

export type {
	CaptionCuePayload,
	CaptionWordPayload,
	CaptureArea,
	CapturePick,
	CapturePickerWindow,
	CursorInteractionType,
	CursorTelemetryPoint,
	CursorVisualType,
	NativeCaptureDiagnostics,
	NativeMacRecordingOptions,
	ProcessedDesktopSource,
	ProjectLibraryEntry,
	RecordingSessionData,
	SelectedSource,
} from "../../shared/ipc/types";

export type AreaCapturePick = Extract<CapturePick, { kind: "area" }>;

export type WindowBounds = {
	x: number;
	y: number;
	width: number;
	height: number;
};

export type RecordingSessionManifest = {
	version: 1 | 2;
	videoFileName: string;
	webcamFileName?: string | null;
	timeOffsetMs?: number;
};

export type NativeMacWindowSource = {
	id: string;
	name: string;
	display_id?: string;
	appName?: string;
	windowTitle?: string;
	bundleId?: string;
	appIcon?: string | null;
	x?: number;
	y?: number;
	width?: number;
	height?: number;
	/** Process that owns the window. */
	ownerPid?: number;
};

export type AudioSyncAdjustment = {
	mode: "none" | "tempo" | "delay" | "pad";
	delayMs: number;
	tempoRatio: number;
	durationDeltaMs: number;
};

export type CompanionAudioCandidate = {
	/** Which sidecar file names these are (constants.ts COMPANION_AUDIO_LAYOUTS). */
	layout: "native-m4a" | "pcm-wav" | "native-system-browser-mic" | "browser-webm";
	systemPath: string;
	micPath: string;
	usablePaths: string[];
};

export type WhisperJsonToken = {
	text?: unknown;
	offsets?: {
		from?: unknown;
		to?: unknown;
	};
};

export type WhisperJsonSegment = {
	text?: unknown;
	offsets?: {
		from?: unknown;
		to?: unknown;
	};
	tokens?: unknown;
};

/** What the native capture handlers need from the renderer-published recording state. */
export type RecordingStateControl = {
	/** True after set-recording-state(true): a recording the user sees, not a countdown. */
	isUserRecording: () => boolean;
	setRecordingState: (recording: boolean, startedAtMs?: unknown) => void;
};
