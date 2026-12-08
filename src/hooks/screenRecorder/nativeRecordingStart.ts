import { notifyToastError } from "@/lib/notifications/toastBus";
import type { PreparedRecordingStart, RecordingStartOptions } from "./captureBackend";
import { logNativeCaptureDiagnostics } from "./nativeCaptureDiagnostics";
import { getErrorMessage } from "./recorderErrors";
import type { RecorderSessionPort as RecorderSession } from "./recorderSessionTypes";

const MICROPHONE_FALLBACK_ERROR_TOAST_ID = "recording-microphone-fallback-error";

type NativeCaptureStartResult = Awaited<
	ReturnType<Window["electronAPI"]["startNativeScreenRecording"]>
>;

/**
 * One start of a native capture: launch the capture helper, run the countdown over the paused
 * ("warm") capture, then start the webcam and microphone sidecars with it. Every step checks
 * `startWasCancelled` after it awaits and stops there.
 */
export class NativeRecordingStart {
	/** With a countdown, the helper starts paused behind it and resumes when it ends. */
	private readonly warmStart: boolean;

	constructor(
		private readonly session: RecorderSession,
		private readonly options: RecordingStartOptions,
		private readonly startWasCancelled: () => boolean,
	) {
		this.warmStart = options.countdownDelay > 0;
	}

	async run(preparedStart: PreparedRecordingStart) {
		const { session, options, startWasCancelled } = this;
		const { native } = session;
		const { selectedSource, micLabel, webcamLabel } = preparedStart;
		const nativeResult = await window.electronAPI.startNativeScreenRecording(selectedSource, {
			capturesSystemAudio: options.systemAudioEnabled,
			capturesMicrophone: options.microphoneEnabled,
			microphoneDeviceId: options.microphoneDeviceId,
			microphoneLabel: micLabel,
			captureWebcam: options.webcamEnabled,
			webcamDeviceId: options.webcamDeviceId,
			webcamLabel,
			// Main loads the countdown window while the helper boots so the
			// countdown appears as soon as the first frame is paused.
			prepareCountdown: this.warmStart,
		});
		if (!(await this.acceptStartResult(nativeResult))) {
			return;
		}

		native.browserMicrophoneRequired =
			options.microphoneEnabled && Boolean(nativeResult.microphoneFallbackRequired);
		native.recording = true;
		if (nativeResult.nativeWebcam) {
			// The helper records the camera; drop the prepared browser recorder
			// (never started) and its camera stream.
			native.webcamActive = true;
			session.webcam.releasePrepared();
		}
		if (this.warmStart && !(await this.runWarmStart())) {
			return;
		}
		if (startWasCancelled()) {
			return;
		}

		// Native video already has its first frame when readiness is reported.
		// Keep IPC delivery latency in sidecar offsets; countdown resume starts
		// a fresh user-facing clock after the warm capture was paused.
		const mainStartedAt = this.warmStart
			? Date.now()
			: (nativeResult.captureStartedAtMs ?? Date.now());
		session.mic.startDelayMs = null;
		session.startTakeClock(mainStartedAt);

		if (nativeResult.microphoneFallbackRequired && options.microphoneEnabled) {
			const microphoneStarted = await this.startMicrophoneFallback(mainStartedAt);
			if (!microphoneStarted) return;
		}
		if (startWasCancelled()) {
			await session.mic.stop();
			await session.webcam.stop();
			session.cleanupCapturedMedia();
			return;
		}

		session.updateRecording(true);
		await session.notifyRecordingStarted(
			mainStartedAt,
			"Failed to notify main process that native recording started:",
		);
	}

	/** Checks the native start result. False when the start stops (cancelled or failed). */
	private async acceptStartResult(nativeResult: NativeCaptureStartResult) {
		const { session } = this;
		if (nativeResult.success && this.startWasCancelled()) {
			session.native.recording = true;
			session.native.warmStartActive = this.warmStart;
			await session.native.discardActive();
			await session.releaseStartCapture();
			return false;
		}
		if (!nativeResult.success) {
			if (!nativeResult.userNotified) {
				throw new Error(
					nativeResult.error ??
						nativeResult.message ??
						"Failed to start native screen recording",
				);
			}
			session.updateRecording(false);
			await session.releaseStartCapture();
			return false;
		}
		return true;
	}

	/**
	 * Warm start: pause the running native capture for the countdown, then resume it.
	 * False when the start stops.
	 */
	private async runWarmStart() {
		const { session, startWasCancelled } = this;
		session.native.warmStartActive = true;
		const pauseResult = await window.electronAPI.pauseNativeScreenRecording();
		if (startWasCancelled()) {
			return false;
		}
		if (!pauseResult.success) {
			throw new Error(
				pauseResult.error ??
					pauseResult.message ??
					"Failed to pause native capture before countdown",
			);
		}

		if (session.native.browserMicrophoneRequired) {
			try {
				await session.mic.prepare(this.options.microphoneDeviceId);
			} catch (micError) {
				await this.failMicrophoneSetup(micError);
			}
			if (startWasCancelled()) return false;
		}

		if (!(await this.runCountdown())) {
			return false;
		}

		const resumeResult = await window.electronAPI.resumeNativeScreenRecording();
		if (startWasCancelled()) {
			return false;
		}
		if (!resumeResult.success) {
			throw new Error(
				resumeResult.error ??
					resumeResult.message ??
					"Failed to resume native capture after countdown",
			);
		}
		session.native.warmStartActive = false;
		return true;
	}

	/** The countdown over the paused warm capture. False when the start stops. */
	private runCountdown() {
		const { session, startWasCancelled } = this;
		return session.runCountdown(this.options.countdownDelay, startWasCancelled, async () => {
			if (!startWasCancelled()) {
				await session.native.discardActive();
			}
			await session.releaseStartCapture();
		});
	}

	/**
	 * When native mic capture is unavailable or explicitly bypassed, record the mic via
	 * browser getUserMedia as a sidecar file. False when the start was cancelled.
	 */
	private async startMicrophoneFallback(mainStartedAt: number) {
		const { mic } = this.session;
		void logNativeCaptureDiagnostics("start-browser-microphone-fallback");
		console.info("Using browser microphone processing for this recording.");
		try {
			const recorder = mic.recorder ?? (await mic.prepare(this.options.microphoneDeviceId));
			if (this.startWasCancelled()) return false;
			mic.begin(recorder, mainStartedAt);
		} catch (micError) {
			await this.failMicrophoneSetup(micError);
		}
		return true;
	}

	/** Reports a browser microphone fallback that could not start and aborts the start. */
	private async failMicrophoneSetup(micError: unknown): Promise<never> {
		const { session } = this;
		await session.mic.stop();
		session.mic.resetMetadata();
		console.warn("Browser microphone fallback failed:", micError);
		const permissionDenied =
			micError instanceof DOMException &&
			(micError.name === "NotAllowedError" || micError.name === "SecurityError");
		notifyToastError(
			permissionDenied
				? "Microphone permission denied. Recording was not started."
				: `${getErrorMessage(micError)}. Recording was not started.`,
			{ id: MICROPHONE_FALLBACK_ERROR_TOAST_ID, duration: 10000 },
		);
		// Release the provisional native capture before the outer catch
		// opens its blocking startup-error dialog.
		await session.native.discardActive();
		throw new Error(`Microphone capture could not start: ${getErrorMessage(micError)}`);
	}
}
