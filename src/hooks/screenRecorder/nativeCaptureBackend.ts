import type {
	CaptureBackend,
	PreparedRecordingStart,
	RecordingStartOptions,
} from "./captureBackend";
import {
	buildNativeCaptureFailureMessage,
	logNativeCaptureDiagnostics,
} from "./nativeCaptureDiagnostics";
import { type NativeCaptureStopResult, stopAndDiscardNativeCapture } from "./nativeCaptureDiscard";
import { NativeRecordingStart } from "./nativeRecordingStart";
import { getErrorMessage } from "./recorderErrors";
import type {
	NativeCaptureBackendHandle,
	RecorderSessionPort as RecorderSession,
} from "./recorderSessionTypes";
import {
	finalizeNativeMacAudioBeforeEditor,
	finalizeRecordingSession,
	finishNativeWebcamInBackground,
	recoverNativeRecordingSession,
} from "./recordingFinalization";

/**
 * Records through the macOS capture helper. The renderer adds a microphone sidecar when the
 * helper can't record the microphone, and a webcam sidecar when it doesn't record the webcam.
 */
export class NativeCaptureBackend implements CaptureBackend, NativeCaptureBackendHandle {
	readonly runsOwnCountdown = true;
	/** The capture helper is capturing for this bar (warming up, recording or paused). */
	recording = false;
	/** The capture runs paused behind the countdown; stopping it now discards it. */
	warmStartActive = false;
	/** The helper can't record the microphone, so the take needs the browser sidecar. */
	browserMicrophoneRequired = false;
	/** The capture helper records the webcam, not the renderer. */
	webcamActive = false;
	private pendingCleanupPath: string | null = null;
	private stopRequestInFlight = false;

	constructor(private readonly session: RecorderSession) {}

	/** A capture still runs, or its file still waits to be deleted. */
	get holdsCapture() {
		return this.recording || Boolean(this.pendingCleanupPath);
	}

	start(
		prepared: PreparedRecordingStart,
		options: RecordingStartOptions,
		startWasCancelled: () => boolean,
	) {
		return new NativeRecordingStart(this.session, options, startWasCancelled).run(prepared);
	}

	/** Stops the capture and deletes its files. True when nothing is left behind. */
	async discardActive() {
		const pendingPath = this.pendingCleanupPath;
		if (pendingPath) {
			try {
				await window.electronAPI.deleteRecordingFile(pendingPath);
				this.pendingCleanupPath = null;
			} catch (error) {
				console.warn("Failed to delete pending native capture file:", error);
			}
		}

		if (!this.recording) {
			return this.pendingCleanupPath === null;
		}
		if (this.stopRequestInFlight) {
			return false;
		}

		this.stopRequestInFlight = true;
		let result: Awaited<ReturnType<typeof stopAndDiscardNativeCapture>>;
		try {
			result = await stopAndDiscardNativeCapture({
				stopNativeScreenRecording: () => window.electronAPI.stopNativeScreenRecording(),
				deleteRecordingFile: (path) => window.electronAPI.deleteRecordingFile(path),
			});
		} finally {
			this.stopRequestInFlight = false;
		}

		if (result.stopSucceeded) {
			this.recording = false;
			this.warmStartActive = false;
		}

		if (!result.deleteSucceeded && result.path) {
			this.pendingCleanupPath = result.path;
		}

		if (!result.stopSucceeded || !result.deleteSucceeded) {
			console.warn("Failed to fully discard native capture:", result.error);
			return false;
		}

		return true;
	}

	stop() {
		if (this.warmStartActive) {
			this.session.updateRecording(false);
			void this.discardWarmCapture();
			return;
		}
		if (this.stopRequestInFlight) {
			return;
		}
		this.stopRequestInFlight = true;
		this.session.updateRecording(false);
		this.session.dispatch("finalizingStarted");
		void this.finishRecording();
	}

	/** Stopped during the warm-up countdown: nothing was recorded yet. */
	private async discardWarmCapture() {
		const { session } = this;
		await this.discardActive();
		session.cleanupCapturedMedia();
		await Promise.allSettled([
			session.mic.stop(),
			session.webcam.stop(),
			window.electronAPI.setRecordingState(false),
		]);
	}

	/** Stops the capture and its sidecars, saves the microphone and opens the editor. */
	private async finishRecording() {
		const { session } = this;
		const stopStart = performance.now();
		console.log("[PERF:RENDERER] Total Stop Sequence: STARTED");

		const fallbackStartDelayMs = session.mic.startDelayMs;
		const fallbackTrackSettings = session.mic.trackSettings;
		session.clock.markResumed(Date.now());
		const micFallbackBlobPromise = session.mic.stop();
		let webcamPathPromise = session.webcam.stop();
		// The background task handles this rejection after required audio is saved.
		void webcamPathPromise.catch(() => undefined);

		const result = await this.stopCapture();
		if (this.webcamActive) {
			this.webcamActive = false;
			session.webcam.timeOffsetMs = result.webcamTimeOffsetMs ?? 0;
			webcamPathPromise = Promise.resolve(result.webcamPath ?? null);
		}

		try {
			await window.electronAPI.setRecordingState(false);
		} catch (stateError) {
			console.warn("Failed to reset main-process recording state:", stateError);
		}

		if (!result.success || !result.path) {
			await this.recoverFailedStop(
				result,
				micFallbackBlobPromise,
				fallbackStartDelayMs,
				stopStart,
			);
			return;
		}

		const finalPath = result.path;

		// An export started before microphone publication keeps the incomplete
		// source list even after the editor receives the late-audio refresh.
		try {
			await finalizeNativeMacAudioBeforeEditor({
				microphoneRequired: this.browserMicrophoneRequired,
				persistMicrophoneSidecar: () =>
					session.mic.store(
						micFallbackBlobPromise,
						finalPath,
						fallbackStartDelayMs,
						fallbackTrackSettings,
					),
				openEditor: () => finalizeRecordingSession(session, finalPath, null),
			});
		} catch (audioError) {
			console.error("Failed to finalize macOS microphone audio:", audioError);
			await session.notifyFinalizationFailure(
				`${getErrorMessage(audioError)} The video was saved at ${finalPath}.`,
			);
			return;
		}

		// 2. Finish the webcam in the background so the editor can keep playing the
		// main video and reveal the webcam as soon as that file is ready.
		void finishNativeWebcamInBackground(session, finalPath, webcamPathPromise, stopStart);
	}

	private async stopCapture(): Promise<NativeCaptureStopResult> {
		const ipcStopStart = performance.now();
		console.log("[PERF:RENDERER] IPC: stopNativeScreenRecording: STARTED");
		let result: NativeCaptureStopResult;
		try {
			result = await window.electronAPI.stopNativeScreenRecording();
		} catch (error) {
			result = { success: false, error: getErrorMessage(error) };
		}
		this.stopRequestInFlight = false;
		console.log(
			`[PERF:RENDERER] IPC: stopNativeScreenRecording: COMPLETED in ${(performance.now() - ipcStopStart).toFixed(2)}ms`,
		);
		if (result.success) {
			this.recording = false;
			this.warmStartActive = false;
		}
		return result;
	}

	/** The stop failed: open what main recovered, or tell the user the take is lost. */
	private async recoverFailedStop(
		result: NativeCaptureStopResult,
		micFallbackBlobPromise: Promise<Blob | null>,
		fallbackStartDelayMs: number | null,
		stopStart: number,
	) {
		console.error("Failed to stop native screen recording:", result.error ?? result.message);
		void logNativeCaptureDiagnostics("stop-native-screen-recording");
		try {
			const recoveredPath = await recoverNativeRecordingSession(
				this.session,
				micFallbackBlobPromise,
				fallbackStartDelayMs,
			);
			if (recoveredPath) {
				console.log(
					`[PERF:RENDERER] Total Stop Sequence (RECOVERED) in ${(performance.now() - stopStart).toFixed(2)}ms`,
				);
				return;
			}
		} catch (recoveryError) {
			console.error("Failed to recover native screen recording:", recoveryError);
		}

		const failureMessage = await buildNativeCaptureFailureMessage(
			"stop-native-screen-recording",
			"Failed to finish the macOS recording, so the editor was not opened.",
		);
		await this.session.notifyFinalizationFailure(failureMessage);
	}

	pause() {
		void this.pauseCapture();
	}

	private async pauseCapture() {
		const result = await window.electronAPI.pauseNativeScreenRecording();
		if (!result.success) {
			console.error(
				"Failed to pause native screen recording:",
				result.error ?? result.message,
			);
			return;
		}

		this.session.webcam.pause();
		this.session.mic.pause();
		await this.session.enterPause();
	}

	resume() {
		void this.resumeCapture();
	}

	private async resumeCapture() {
		const result = await window.electronAPI.resumeNativeScreenRecording();
		if (!result.success) {
			console.error(
				"Failed to resume native screen recording:",
				result.error ?? result.message,
			);
			return;
		}

		this.session.webcam.resume();
		this.session.mic.resume();
		await this.session.leavePause();
	}

	async cancel(recordersStopped: Promise<void>[]) {
		this.session.updateRecording(false);
		window.electronAPI.setRecordingState(false);
		await Promise.allSettled([
			this.discardActive(),
			this.session.mic.stop(),
			...recordersStopped,
		]);
	}

	/** The recorder bar is going away: stop (or discard) whatever capture is left. */
	releaseOnUnmount() {
		if (!this.recording) {
			if (this.pendingCleanupPath) {
				void this.discardActive();
			}
			return;
		}
		if (this.warmStartActive) {
			void this.discardActive();
			return;
		}
		if (this.stopRequestInFlight) {
			return;
		}
		this.stopRequestInFlight = true;
		void window.electronAPI
			.stopNativeScreenRecording()
			.then((result) => {
				if (result.success) {
					this.recording = false;
				}
			})
			.catch((error) => {
				console.warn("Failed to stop native capture during cleanup:", error);
			})
			.finally(() => {
				this.stopRequestInFlight = false;
			});
	}
}
