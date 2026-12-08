import type { SelectedSource } from "../../../shared/ipc/types";

/** The recorder bar's setup when a start begins; the start keeps it until it ends. */
export type RecordingStartOptions = {
	countdownDelay: number;
	microphoneEnabled: boolean;
	microphoneDeviceId: string | undefined;
	systemAudioEnabled: boolean;
	webcamEnabled: boolean;
	webcamDeviceId: string | undefined;
};

/** What a start settled before capturing: the source, and device names for the capture helper. */
export type PreparedRecordingStart = {
	selectedSource: SelectedSource;
	useNativeCapture: boolean;
	micLabel: string | undefined;
	webcamLabel: string | undefined;
};

/**
 * How the screen is captured.
 * - Native: the macOS capture helper. Every source the picker offers (`screen:`, `window:`,
 *   `area:`) goes through it.
 * - Browser: a desktop getUserMedia stream recorded by MediaRecorder. Only reached when the
 *   desktop bridge has no native capture, as in the Playwright desktop bridge.
 *
 * The start flow picks one per take ({@link usesNativeCapture}); stop, pause, resume and cancel
 * go to the native backend while its capture runs and to the browser backend otherwise.
 */
export interface CaptureBackend {
	/** Native pauses its capture behind the countdown; a browser start waits for it first. */
	readonly runsOwnCountdown: boolean;
	start(
		prepared: PreparedRecordingStart,
		options: RecordingStartOptions,
		startWasCancelled: () => boolean,
	): Promise<void>;
	stop(): void;
	pause(): void;
	resume(): void;
	/** Throws the take away; `recordersStopped` are the sidecar recorders already stopping. */
	cancel(recordersStopped: Promise<void>[]): Promise<void>;
}

export function usesNativeCapture(source: SelectedSource) {
	const sourceId = source.id ?? "";
	return (
		(sourceId.startsWith("screen:") ||
			sourceId.startsWith("window:") ||
			sourceId.startsWith("area:")) &&
		typeof window.electronAPI.startNativeScreenRecording === "function"
	);
}
