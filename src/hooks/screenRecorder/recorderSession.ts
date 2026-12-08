import { notifyToastError } from "@/lib/notifications/toastBus";
import { BrowserCaptureBackend } from "./browserCaptureBackend";
import type { CaptureBackend, PreparedRecordingStart } from "./captureBackend";
import { MicFallbackRecorder } from "./micFallbackRecorder";
import type { MicrophoneLabConfig } from "./microphoneProfile";
import { NativeCaptureBackend } from "./nativeCaptureBackend";
import { IDLE_RECORDER_STATUS, nextRecorderStatus, type RecorderEvent } from "./recorderPhase";
import type { RecorderSessionPort, RecorderUi } from "./recorderSessionTypes";
import { RecordingClock } from "./recordingClock";
import { handleRecordingInterrupted } from "./recordingInterruption";
import { RecordingStartFlow } from "./recordingStartFlow";
import { WebcamSidecarRecorder } from "./webcamSidecarRecorder";

export type { RecorderUi };

/**
 * One recorder bar's capture state, shared by the start flow, the two capture backends and the
 * sidecar recorders. useScreenRecorder creates one per bar.
 */
export class RecorderSession implements RecorderSessionPort {
	readonly clock = new RecordingClock();
	readonly mic: MicFallbackRecorder;
	readonly webcam: WebcamSidecarRecorder;
	readonly native: NativeCaptureBackend;
	readonly browser: BrowserCaptureBackend;
	readonly startFlow: RecordingStartFlow;
	private currentStatus = IDLE_RECORDER_STATUS;
	/** Names the take's files: set when a start begins, and again after a browser countdown. */
	sessionTimestamp: number | null = null;
	/** Set for browser recordings: the editor then starts with its overlay cursor hidden. */
	hideEditorOverlayCursorByDefault = false;
	hasPromptedForReselect = false;
	/** Recordings that ended on the after-recording card: the recorder bar stays open for them. */
	readonly recordingsShownOnCard = new Set<string>();

	constructor(
		readonly ui: RecorderUi,
		labConfig: MicrophoneLabConfig,
	) {
		this.mic = new MicFallbackRecorder(labConfig);
		this.webcam = new WebcamSidecarRecorder(() => this.sessionTimestamp, this.clock);
		this.native = new NativeCaptureBackend(this);
		this.browser = new BrowserCaptureBackend(this, labConfig);
		this.startFlow = new RecordingStartFlow(this);
	}

	/** `recording`, for code that runs between renders. */
	get recordingActive() {
		return this.currentStatus.phase === "recording";
	}

	/** Moves the take on; false when `event` does not apply to where it is. */
	dispatch(event: RecorderEvent) {
		const next = nextRecorderStatus(this.currentStatus, event);
		if (next === this.currentStatus) return false;
		this.currentStatus = next;
		this.ui.setStatus(next);
		return true;
	}

	updateRecording(value: boolean) {
		this.dispatch(value ? "recordingStarted" : "recordingEnded");
	}

	backendFor(prepared: PreparedRecordingStart): CaptureBackend {
		return prepared.useNativeCapture ? this.native : this.browser;
	}

	/** The backend of the take in progress: native while its capture runs, else the browser. */
	private activeBackend(): CaptureBackend {
		return this.native.recording ? this.native : this.browser;
	}

	cleanupCapturedMedia() {
		this.browser.streams.stopTracks();
		this.webcam.releaseCapture();
		this.browser.streams.closeMixingContext();
		this.mic.release();
	}

	/** Releases what a stopped start captured and waits for the webcam recorder. */
	async releaseStartCapture() {
		this.cleanupCapturedMedia();
		await this.webcam.stop();
	}

	/** Starts the webcam with the main capture, and the take's clock at `mainStartedAt`. */
	startTakeClock(mainStartedAt: number) {
		this.webcam.begin();
		this.clock.reset(mainStartedAt);
		this.webcam.timeOffsetMs =
			this.webcam.startTime === null ? 0 : this.webcam.startTime - mainStartedAt;
	}

	/**
	 * Shows the countdown. False, after `release`, when it was cancelled or the start stopped.
	 */
	async runCountdown(
		delay: number,
		startWasCancelled: () => boolean,
		release: () => Promise<void>,
	) {
		this.dispatch("countdownShown");
		try {
			const result = await window.electronAPI.startCountdown(delay);
			if (!result.success || result.cancelled || startWasCancelled()) {
				await release();
				return false;
			}
		} finally {
			this.dispatch("countdownEnded");
		}
		return true;
	}

	/** Tells main the recording started; a failed notification does not stop the recording. */
	async notifyRecordingStarted(mainStartedAt: number, failureMessage: string) {
		try {
			await window.electronAPI.setRecordingState(true, mainStartedAt);
		} catch (stateError) {
			console.warn(failureMessage, stateError);
		}
	}

	async notifyFinalizationFailure(message: string) {
		this.dispatch("finalizingEnded");
		notifyToastError(message, { duration: 10000 });
	}

	stop() {
		this.startFlow.invalidate();
		this.ui.setPaused(false);
		this.activeBackend().stop();
	}

	pause() {
		this.activeBackend().pause();
	}

	resume() {
		this.activeBackend().resume();
	}

	/** The capture paused: pause the clock and the cursor capture. */
	async enterPause() {
		const boundaryMs = Date.now();
		this.clock.markPaused(boundaryMs);
		this.ui.setPaused(true);
		try {
			await window.electronAPI.pauseCursorCapture(boundaryMs);
		} catch (error) {
			console.warn("Failed to pause cursor capture:", error);
		}
	}

	/** The capture resumed: resume the clock and the cursor capture. */
	async leavePause() {
		const boundaryMs = Date.now();
		this.clock.markResumed(boundaryMs);
		this.ui.setPaused(false);
		try {
			await window.electronAPI.resumeCursorCapture(boundaryMs);
		} catch (error) {
			console.warn("Failed to resume cursor capture:", error);
		}
	}

	/** Discards the take. Resolves once the capture is stopped and cleaned up. */
	async cancel(recording: boolean) {
		this.startFlow.invalidate();
		if (!recording) return;
		this.ui.setPaused(false);
		this.clock.markResumed(Date.now());

		// Discard webcam recording regardless of recording mode
		const recordersStopped = [this.webcam.discard()];
		await this.activeBackend().cancel(recordersStopped);
	}

	/** Follows main's recording state and interruptions. Returns the unmount cleanup. */
	listen() {
		const removeRecordingStateListener = window.electronAPI.onRecordingStateChanged((state) => {
			this.updateRecording(state.recording);
		});
		const removeRecordingInterruptedListener = window.electronAPI.onRecordingInterrupted(
			(state) => {
				void handleRecordingInterrupted(this, state);
			},
		);

		return () => {
			this.startFlow.invalidate();
			removeRecordingStateListener?.();
			removeRecordingInterruptedListener?.();
			this.native.releaseOnUnmount();
			this.browser.releaseOnUnmount();
			this.cleanupCapturedMedia();
		};
	}
}
