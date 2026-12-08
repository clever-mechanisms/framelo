import { toast } from "@heroui/react";
import { notifyToastError } from "@/lib/notifications/toastBus";
import { SYSTEM_STOP_SAVED_MESSAGE } from "../../../shared/domain/afterRecording";
import type { RecorderSessionPort as RecorderSession } from "./recorderSessionTypes";
import { recoverNativeRecordingSession } from "./recordingFinalization";

type WindowUnavailableOutcome = "recovered" | "discarded" | "discard-failed" | "recovery-failed";

type RecoverInterruptedRecording = (
	micFallbackBlobPromise?: Promise<Blob | null> | null,
	startDelayMs?: number | null,
) => Promise<string | null>;

export async function resolveWindowUnavailableInterruption({
	confirmKeepRecording,
	recoverRecording,
	discardRecording,
}: {
	confirmKeepRecording?: () => Promise<boolean>;
	recoverRecording: () => Promise<string | null>;
	discardRecording?: () => Promise<boolean>;
}): Promise<WindowUnavailableOutcome> {
	let keepRecording = true;
	if (confirmKeepRecording) {
		try {
			keepRecording = await confirmKeepRecording();
		} catch (error) {
			console.error("Failed to ask whether to keep the interrupted recording:", error);
		}
	}

	if (!keepRecording) {
		try {
			const deleted = (await discardRecording?.()) ?? false;
			return deleted ? "discarded" : "discard-failed";
		} catch (error) {
			console.error("Failed to delete the discarded recording:", error);
			return "discard-failed";
		}
	}

	try {
		return (await recoverRecording()) ? "recovered" : "recovery-failed";
	} catch (error) {
		console.error("Failed to recover interrupted native screen recording:", error);
		return "recovery-failed";
	}
}

/** Deletes the interrupted native recording and its webcam file. */
async function discardInterruptedRecording(webcamPathPromise: Promise<string | null>) {
	const webcamPath = await webcamPathPromise;
	const discarded = await window.electronAPI.discardNativeScreenRecording();
	if (!discarded.success) return false;
	return webcamPath ? (await window.electronAPI.deleteRecordingFile(webcamPath)).success : true;
}

/**
 * The recorded window closed: ask whether to keep the take, then recover or discard it.
 * True when that settled the interruption.
 */
async function settleWindowUnavailableInterruption(
	recoverRecording: RecoverInterruptedRecording,
	microphoneBlobPromise: Promise<Blob | null>,
	microphoneStartDelayMs: number | null,
	webcamPathPromise: Promise<string | null>,
) {
	const confirmKeepRecording =
		typeof window.electronAPI?.confirmKeepInterruptedRecording === "function"
			? window.electronAPI.confirmKeepInterruptedRecording
			: undefined;
	const outcome = await resolveWindowUnavailableInterruption({
		confirmKeepRecording,
		recoverRecording: () => recoverRecording(microphoneBlobPromise, microphoneStartDelayMs),
		discardRecording: () => discardInterruptedRecording(webcamPathPromise),
	});
	if (outcome === "recovered") {
		return true;
	}
	if (outcome === "discard-failed") {
		notifyToastError(
			"Couldn't delete the discarded recording. It may still be in your recordings folder.",
		);
	}
	if (outcome === "discarded" || outcome === "discard-failed") {
		await window.electronAPI.openSourceSelector();
		return true;
	}
	return false;
}

/** Recovers an interrupted native recording. True when it was recovered. */
async function recoverInterruptedRecording(
	recoverRecording: RecoverInterruptedRecording,
	microphoneBlobPromise: Promise<Blob | null>,
	microphoneStartDelayMs: number | null,
) {
	try {
		const recoveredPath = await recoverRecording(microphoneBlobPromise, microphoneStartDelayMs);
		if (recoveredPath) {
			return true;
		}
	} catch (recoveryError) {
		console.error("Failed to recover interrupted native screen recording:", recoveryError);
	}
	return false;
}

/**
 * Main reports that the capture was interrupted: end the take, then recover it (asking first
 * whether to keep it when the recorded window closed).
 */
export async function handleRecordingInterrupted(
	session: RecorderSession,
	state: { reason: string; message: string },
) {
	session.dispatch("finalizingStarted");
	try {
		session.startFlow.invalidate();
		session.updateRecording(false);
		session.native.recording = false;
		session.native.warmStartActive = false;
		// Stop and drain the sidecar recorders before cleanup clears their chunks.
		const microphoneStartDelayMs = session.mic.startDelayMs;
		const microphoneBlobPromise = session.mic.stop();
		const webcamPathPromise = session.webcam.stop();
		await Promise.allSettled([microphoneBlobPromise, webcamPathPromise]);
		session.cleanupCapturedMedia();
		await window.electronAPI.setRecordingState(false);

		const recoverRecording: RecoverInterruptedRecording = (blobPromise, startDelayMs) =>
			recoverNativeRecordingSession(session, blobPromise, startDelayMs);
		const settled =
			state.reason === "window-unavailable"
				? await settleWindowUnavailableInterruption(
						recoverRecording,
						microphoneBlobPromise,
						microphoneStartDelayMs,
						webcamPathPromise,
					)
				: await recoverInterruptedRecording(
						recoverRecording,
						microphoneBlobPromise,
						microphoneStartDelayMs,
					);
		if (settled) {
			if (state.reason === "system-stop-sharing") toast(SYSTEM_STOP_SAVED_MESSAGE);
			return;
		}

		if (state.reason === "window-unavailable" && !session.hasPromptedForReselect) {
			session.hasPromptedForReselect = true;
			alert(state.message);
			await window.electronAPI.openSourceSelector();
		} else {
			console.error(state.message);
			notifyToastError(
				state.reason === "system-stop-sharing"
					? "Couldn’t recover the recording after macOS stopped screen sharing."
					: state.message,
			);
		}
	} finally {
		session.dispatch("finalizingEnded");
	}
}
