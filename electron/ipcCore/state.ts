import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type {
	CursorVisualType,
	NativeCaptureDiagnostics,
	NativeMacWindowSource,
	RecordingSessionData,
	SelectedSource,
} from "./types";

type CachedNativeVideoEncoder = {
	ffmpegPath: string;
	encodingMode: string;
	encoderName: string;
};

interface IpcState {
	// ── Source selection ──────────────────────────────────────────────────────
	selectedSource: SelectedSource | null;

	// ── Project / video state ─────────────────────────────────────────────────
	currentProjectPath: string | null;
	currentVideoPath: string | null;
	currentRecordingSession: RecordingSessionData | null;

	// ── Native cursor monitor ─────────────────────────────────────────────────
	nativeCursorMonitorProcess: ChildProcessWithoutNullStreams | null;
	nativeCursorMonitorOutputBuffer: string;

	// ── Diagnostics ───────────────────────────────────────────────────────────
	lastNativeCaptureDiagnostics: NativeCaptureDiagnostics | null;

	// ── Recordings directory ──────────────────────────────────────────────────
	customRecordingsDir: string | null;
	recordingsDirLoaded: boolean;

	// ── Countdown ─────────────────────────────────────────────────────────────
	countdownInProgress: boolean;
	countdownRemaining: number | null;

	// ── Cursor visual type ────────────────────────────────────────────────────
	currentCursorVisualType: CursorVisualType | undefined;

	// Cursor telemetry of the recording in progress: cursor/captureSession.ts.

	// ── Native macOS window source cache ─────────────────────────────────────
	cachedNativeMacWindowSources: NativeMacWindowSource[] | null;
	cachedNativeMacWindowSourcesAtMs: number;

	// ── Native video export ───────────────────────────────────────────────────
	cachedNativeVideoEncoder: CachedNativeVideoEncoder | null;

	// ── Native helper migration ───────────────────────────────────────────────
	nativeHelperMigrationPromise: Promise<void> | null;
}

const state: IpcState = {
	selectedSource: null,
	currentProjectPath: null,
	currentVideoPath: null,
	currentRecordingSession: null,
	nativeCursorMonitorProcess: null,
	nativeCursorMonitorOutputBuffer: "",
	lastNativeCaptureDiagnostics: null,
	customRecordingsDir: null,
	recordingsDirLoaded: false,
	countdownInProgress: false,
	countdownRemaining: null,
	currentCursorVisualType: undefined,
	cachedNativeMacWindowSources: null,
	cachedNativeMacWindowSourcesAtMs: 0,
	cachedNativeVideoEncoder: null,
	nativeHelperMigrationPromise: null,
};

/**
 * Main-process IPC state. Read it here; write it only through the setters
 * below so side effects (e.g. current-video listeners) always run.
 */
export const ipcState: Readonly<IpcState> = state;

// ── Security: approved read paths ─────────────────────────────────────────────
export const approvedLocalReadPaths = new Set<string>();

// ── Setters ───────────────────────────────────────────────────────────────────

export function setSelectedSource(v: SelectedSource | null) {
	state.selectedSource = v;
}
export function setCurrentProjectPath(v: string | null) {
	state.currentProjectPath = v;
}
const currentVideoPathListeners = new Set<(previous: string | null) => void>();
/** Called after the editor's current video changes (e.g. to swap in a finished audio mix). */
export function onCurrentVideoPathChange(listener: (previous: string | null) => void) {
	currentVideoPathListeners.add(listener);
	return () => {
		currentVideoPathListeners.delete(listener);
	};
}
export function setCurrentVideoPath(v: string | null) {
	const previous = state.currentVideoPath;
	state.currentVideoPath = v;
	if (previous === v) return;
	for (const listener of currentVideoPathListeners) listener(previous);
}
export function setCurrentRecordingSession(v: RecordingSessionData | null) {
	state.currentRecordingSession = v;
}

export function setNativeCursorMonitorProcess(v: ChildProcessWithoutNullStreams | null) {
	state.nativeCursorMonitorProcess = v;
}
export function setNativeCursorMonitorOutputBuffer(v: string) {
	state.nativeCursorMonitorOutputBuffer = v;
}

export function setLastNativeCaptureDiagnostics(v: NativeCaptureDiagnostics | null) {
	state.lastNativeCaptureDiagnostics = v;
}

export function setCustomRecordingsDir(v: string | null) {
	state.customRecordingsDir = v;
}
export function setRecordingsDirLoaded(v: boolean) {
	state.recordingsDirLoaded = v;
}

export function setCountdownInProgress(v: boolean) {
	state.countdownInProgress = v;
}
export function setCountdownRemaining(v: number | null) {
	state.countdownRemaining = v;
}

export function setCurrentCursorVisualType(v: CursorVisualType | undefined) {
	state.currentCursorVisualType = v;
}

export function setCachedNativeMacWindowSources(v: NativeMacWindowSource[] | null) {
	state.cachedNativeMacWindowSources = v;
}
export function setCachedNativeMacWindowSourcesAtMs(v: number) {
	state.cachedNativeMacWindowSourcesAtMs = v;
}

export function setCachedNativeVideoEncoder(v: CachedNativeVideoEncoder | null) {
	state.cachedNativeVideoEncoder = v;
}

export function setNativeHelperMigrationPromise(v: Promise<void> | null) {
	state.nativeHelperMigrationPromise = v;
}
