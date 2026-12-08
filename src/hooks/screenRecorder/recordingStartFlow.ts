import {
	type PreparedRecordingStart,
	type RecordingStartOptions,
	usesNativeCapture,
} from "./captureBackend";
import type {
	RecorderSessionPort as RecorderSession,
	RecordingStartFlowHandle,
} from "./recorderSessionTypes";

/** True when screen recording and accessibility are granted; otherwise shows the permissions. */
export async function preparePermissions() {
	const [screen, accessibility] = await Promise.all([
		window.electronAPI.getScreenRecordingPermissionStatus(),
		window.electronAPI.getAccessibilityPermissionStatus(),
	]);
	if (
		screen.success &&
		screen.status === "granted" &&
		accessibility.success &&
		accessibility.trusted
	)
		return true;
	await window.electronAPI.showRecordingPermissions();
	return false;
}

/** The label of the device the capture helper should open (it matches devices by name). */
async function findDeviceLabel(kind: MediaDeviceKind, deviceId: string | undefined) {
	const devices = await navigator.mediaDevices.enumerateDevices();
	return devices.find((d) => d.deviceId === deviceId && d.kind === kind)?.label || undefined;
}

/**
 * Starting a recording, one take at a time:
 *
 *   prepare (source, permissions, webcam) → countdown (browser capture only)
 *     → backend start (native runs its own warm countdown) → recording
 *
 * A start can be cancelled at any step: {@link invalidate} bumps the generation, and each step
 * checks `startWasCancelled` after it awaits and stops there. Stop, cancel and unmount
 * invalidate too. Whatever the outcome, {@link settle} releases a cancelled start's capture and
 * main's startup protection before the next start may begin.
 */
export class RecordingStartFlow implements RecordingStartFlowHandle {
	private generation = 0;
	private pending: Promise<void> | null = null;

	constructor(private readonly session: RecorderSession) {}

	/** Cancels the start in progress, if any: it stops at its next step. */
	invalidate() {
		this.generation += 1;
	}

	async start(options: RecordingStartOptions) {
		// One start at a time: the bar stays starting until this one settled.
		if (!this.session.dispatch("startBegan")) {
			return;
		}
		const startGeneration = this.generation + 1;
		this.generation = startGeneration;
		const startWasCancelled = () => this.generation !== startGeneration;

		this.session.hasPromptedForReselect = false;
		let finishStart!: () => void;
		this.pending = new Promise<void>((resolve) => {
			finishStart = resolve;
		});

		try {
			await this.run(options, startWasCancelled);
		} catch (error) {
			await this.handleFailure(error, startWasCancelled);
		} finally {
			await this.settle(startWasCancelled);
			this.pending = null;
			this.session.dispatch("startSettled");
			finishStart();
		}
	}

	/**
	 * Cancels a start that has not begun recording and waits until its capture is released.
	 * False when the recording already began.
	 */
	async cancel() {
		if (this.session.recordingActive) return false;
		const pending = this.pending;
		if (!pending) return true;
		this.invalidate();
		await window.electronAPI.cancelCountdown();
		// Wait for native warm-up, webcam and microphone cleanup before picking again.
		await pending;
		if (this.session.native.holdsCapture)
			throw new Error("Could not stop the pending capture. Try again.");
		return true;
	}

	private async run(options: RecordingStartOptions, startWasCancelled: () => boolean) {
		const { session } = this;
		const preparedStart = await this.prepare(options);
		if (!preparedStart || startWasCancelled()) {
			await session.releaseStartCapture();
			return;
		}

		session.native.webcamActive = false;
		const backend = session.backendFor(preparedStart);
		if (
			options.countdownDelay > 0 &&
			!backend.runsOwnCountdown &&
			!(await this.runCountdown(options.countdownDelay, startWasCancelled))
		) {
			return;
		}

		await backend.start(preparedStart, options, startWasCancelled);
	}

	private async prepare(options: RecordingStartOptions): Promise<PreparedRecordingStart | null> {
		const { session } = this;
		session.native.browserMicrophoneRequired = false;
		session.hideEditorOverlayCursorByDefault = false;
		const selectedSource = await window.electronAPI.getSelectedSource();
		if (!selectedSource) {
			alert("Please select a source to record");
			return null;
		}

		const permissionsReady = await preparePermissions();
		if (!permissionsReady) {
			return null;
		}

		session.sessionTimestamp = Date.now();
		session.clock.reset(session.sessionTimestamp);
		await session.webcam.prepare(options.webcamEnabled, options.webcamDeviceId);

		const useNativeCapture = usesNativeCapture(selectedSource);

		let micLabel: string | undefined;
		if (useNativeCapture && options.microphoneEnabled) {
			micLabel = await findDeviceLabel("audioinput", options.microphoneDeviceId).catch(
				// Fall through - native process will use the default mic.
				() => undefined,
			);
		}

		// The capture helper matches cameras by name, like microphones; no choice means the
		// default camera.
		let webcamLabel: string | undefined;
		if (useNativeCapture && options.webcamEnabled && options.webcamDeviceId) {
			webcamLabel = await findDeviceLabel("videoinput", options.webcamDeviceId).catch(
				// Keep the selected ID; an unresolved device falls back to browser capture.
				() => undefined,
			);
		}

		return { selectedSource, useNativeCapture, micLabel, webcamLabel };
	}

	/** The countdown before a browser start. False when the start stops. */
	private async runCountdown(delay: number, startWasCancelled: () => boolean) {
		const { session } = this;
		if (
			!(await session.runCountdown(delay, startWasCancelled, () =>
				session.releaseStartCapture(),
			))
		) {
			return false;
		}
		session.sessionTimestamp = Date.now();
		session.clock.reset(session.sessionTimestamp);
		return true;
	}

	/** A start failed: release what it captured and tell the user (unless it was cancelled). */
	private async handleFailure(error: unknown, startWasCancelled: () => boolean) {
		const { session } = this;
		session.updateRecording(false);
		if (session.native.recording) {
			await session.native.discardActive();
		}
		try {
			await window.electronAPI.setRecordingState(false);
		} catch (stateError) {
			console.warn("Failed to reset main-process recording state:", stateError);
		} finally {
			await session.releaseStartCapture();
		}
		if (!startWasCancelled()) {
			console.error("Failed to start recording:", error);
			alert(
				error instanceof Error
					? `Failed to start recording: ${error.message}`
					: "Failed to start recording",
			);
		}
	}

	/** Cleans up a cancelled start and releases main's recording startup protection. */
	private async settle(startWasCancelled: () => boolean) {
		const { session } = this;
		try {
			if (startWasCancelled()) {
				try {
					await session.native.discardActive();
				} finally {
					session.cleanupCapturedMedia();
					await Promise.allSettled([
						session.mic.stop(),
						session.webcam.stop(),
						window.electronAPI.setRecordingState(false),
					]);
				}
			}
		} catch (error) {
			console.warn("Failed to clean up canceled recording startup:", error);
		}
		try {
			await window.electronAPI.finishRecordingStartup();
		} catch (error) {
			console.warn("Failed to release recording startup protection:", error);
		}
	}
}
