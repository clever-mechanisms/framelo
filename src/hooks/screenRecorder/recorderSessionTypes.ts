import type { CaptureBackend, PreparedRecordingStart } from "./captureBackend";
import type { MicFallbackRecorder } from "./micFallbackRecorder";
import type { RecorderEvent, RecorderStatus } from "./recorderPhase";
import type { RecordingClock } from "./recordingClock";
import type { WebcamSidecarRecorder } from "./webcamSidecarRecorder";

/** The React state the recorder drives. */
export type RecorderUi = {
	setStatus: (status: RecorderStatus) => void;
	setPaused: (paused: boolean) => void;
	setMicrophoneEnabledWithoutSaving: (enabled: boolean) => void;
};

/** Subset of NativeCaptureBackend accessed by session collaborators. */
export interface NativeCaptureBackendHandle {
	recording: boolean;
	warmStartActive: boolean;
	webcamActive: boolean;
	browserMicrophoneRequired: boolean;
	readonly holdsCapture: boolean;
	discardActive(): Promise<boolean>;
}

/** Subset of RecordingStartFlow accessed by session collaborators. */
export interface RecordingStartFlowHandle {
	invalidate(): void;
}

/**
 * Contract for the recorder bar's capture session shared across backends, start flow,
 * finalization, and interruption handling.
 */
export interface RecorderSessionPort {
	readonly clock: RecordingClock;
	readonly mic: MicFallbackRecorder;
	readonly webcam: WebcamSidecarRecorder;
	readonly native: NativeCaptureBackendHandle;
	readonly startFlow: RecordingStartFlowHandle;
	readonly ui: RecorderUi;
	sessionTimestamp: number | null;
	hideEditorOverlayCursorByDefault: boolean;
	hasPromptedForReselect: boolean;
	readonly recordingsShownOnCard: Set<string>;
	readonly recordingActive: boolean;
	dispatch(event: RecorderEvent): boolean;
	updateRecording(value: boolean): void;
	backendFor(prepared: PreparedRecordingStart): CaptureBackend;
	cleanupCapturedMedia(): void;
	releaseStartCapture(): Promise<void>;
	startTakeClock(mainStartedAt: number): void;
	runCountdown(
		delay: number,
		startWasCancelled: () => boolean,
		release: () => Promise<void>,
	): Promise<boolean>;
	notifyRecordingStarted(mainStartedAt: number, failureMessage: string): Promise<void>;
	notifyFinalizationFailure(message: string): Promise<void>;
	enterPause(): Promise<void>;
	leavePause(): Promise<void>;
	stop(): void;
	pause(): void;
	resume(): void;
	cancel(recording: boolean): Promise<void>;
}
