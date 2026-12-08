import type { RecorderSessionPort as RecorderSession } from "./recorderSessionTypes";

export async function finalizeNativeMacAudioBeforeEditor({
	microphoneRequired = false,
	persistMicrophoneSidecar,
	openEditor,
}: {
	microphoneRequired?: boolean;
	persistMicrophoneSidecar: () => Promise<boolean>;
	openEditor: () => Promise<void>;
}) {
	const microphoneReady = await persistMicrophoneSidecar();
	if (microphoneRequired && !microphoneReady) {
		throw new Error("The microphone audio track could not be saved.");
	}
	await openEditor();
}

/**
 * The webcam file for a recovered native recording: the one the capture helper finished, with
 * its offset, or else whatever the browser webcam recorder holds (`timeOffsetMs` null keeps the
 * offset measured at start).
 */
export async function recoveredWebcam(
	result: { webcamPath?: string; webcamTimeOffsetMs?: number },
	stopBrowserWebcam: () => Promise<string | null>,
): Promise<{ path: string | null; timeOffsetMs: number | null }> {
	if (result.webcamPath) {
		return { path: result.webcamPath, timeOffsetMs: result.webcamTimeOffsetMs ?? 0 };
	}
	return { path: await stopBrowserWebcam(), timeOffsetMs: null };
}

/** Publishes the finished recording, then opens the editor (or the after-recording card). */
export async function finalizeRecordingSession(
	session: RecorderSession,
	videoPath: string,
	webcamPath: string | null,
) {
	const start = performance.now();
	console.log("[PERF:RENDERER] Finalize Session & Switch to Editor: STARTED");
	const shouldHideOverlayCursor = session.hideEditorOverlayCursorByDefault;
	try {
		if (webcamPath) {
			await window.electronAPI.setCurrentRecordingSession({
				videoPath,
				webcamPath,
				timeOffsetMs: session.webcam.timeOffsetMs,
				hideOverlayCursorByDefault: shouldHideOverlayCursor,
			});
		} else {
			await window.electronAPI.setCurrentVideoPath(videoPath, {
				hideOverlayCursorByDefault: shouldHideOverlayCursor,
			});
		}
	} catch (error) {
		console.error("Failed to persist recording session metadata:", error);

		try {
			await window.electronAPI.setCurrentVideoPath(videoPath, {
				hideOverlayCursorByDefault: shouldHideOverlayCursor,
			});
		} catch (fallbackError) {
			console.error("Failed to persist fallback video path:", fallbackError);
		}
	}

	session.dispatch("finalizingEnded");
	// Opens the editor, or the after-recording card when Preferences opt into it.
	if (window.electronAPI.finishRecording) {
		const { view } = await window.electronAPI.finishRecording();
		if (view === "card") session.recordingsShownOnCard.add(videoPath);
	} else {
		await window.electronAPI.switchToEditor();
	}
	console.log(
		`[PERF:RENDERER] Finalize Session & Switch to Editor: COMPLETED in ${(performance.now() - start).toFixed(2)}ms`,
	);
}

/**
 * The recording's background work is done. The editor flow closes the recorder bar to free
 * its hardware; after the card it stays up and the card's file actions may now run.
 */
function releaseRecorderAfterRecording(session: RecorderSession, videoPath: string) {
	if (session.recordingsShownOnCard.delete(videoPath)) {
		void window.electronAPI.markAfterRecordingReady(videoPath);
		return;
	}
	if (typeof window.electronAPI?.hudOverlayClose === "function") {
		window.electronAPI.hudOverlayClose();
	}
}

/** Recovers the native capture main kept after a failed stop. The video path, or null. */
export async function recoverNativeRecordingSession(
	session: RecorderSession,
	micFallbackBlobPromise?: Promise<Blob | null> | null,
	startDelayMs?: number | null,
) {
	if (typeof window.electronAPI?.recoverNativeScreenRecording !== "function") {
		return null;
	}

	const result = await window.electronAPI.recoverNativeScreenRecording();
	if (!result.success || !result.path) {
		return null;
	}

	const { mic, webcam } = session;
	const recoveredPath = result.path;
	const resolvedMicFallbackBlobPromise = micFallbackBlobPromise ?? mic.stop();
	const recovered = await recoveredWebcam(result, () => webcam.stop());
	if (recovered.timeOffsetMs !== null) webcam.timeOffsetMs = recovered.timeOffsetMs;
	await finalizeNativeMacAudioBeforeEditor({
		microphoneRequired: session.native.browserMicrophoneRequired,
		persistMicrophoneSidecar: () =>
			mic.store(resolvedMicFallbackBlobPromise, recoveredPath, startDelayMs),
		openEditor: () => finalizeRecordingSession(session, recoveredPath, recovered.path),
	});

	releaseRecorderAfterRecording(session, recoveredPath);

	return result.path;
}

/** Publishes a native recording's webcam once its file is final, then releases the recorder. */
export async function finishNativeWebcamInBackground(
	session: RecorderSession,
	finalPath: string,
	webcamPathPromise: Promise<string | null>,
	stopStart: number,
) {
	try {
		const webcamReadyPromise = webcamPathPromise.then(async (webcamPath) => {
			console.log(
				"[useScreenRecorder] Background native processing: webcamPath is",
				webcamPath,
			);

			if (webcamPath) {
				try {
					await window.electronAPI.setCurrentRecordingSession({
						videoPath: finalPath,
						webcamPath,
						timeOffsetMs: session.webcam.timeOffsetMs,
						hideOverlayCursorByDefault: session.hideEditorOverlayCursorByDefault,
					});
				} catch (sessionError) {
					console.error(
						"Failed to publish the asynchronously finalized webcam:",
						sessionError,
					);
				}
			}

			return webcamPath;
		});
		let webcamPath: string | null = null;
		try {
			webcamPath = await webcamReadyPromise;
		} catch (webcamError) {
			console.error("[useScreenRecorder] webcam finalization failed:", webcamError);
		}

		console.log("[useScreenRecorder] Emitting setCurrentRecordingSession with:", {
			finalPath,
			webcamPath,
		});

		// Update the session state to notify the editor that all background assets (webcam, mic, etc.) are now ready.
		// This broadcasts a 'recording-session-changed' event that the open editor listens to for re-scanning assets.
		await window.electronAPI.setCurrentRecordingSession({
			videoPath: finalPath,
			webcamPath,
			timeOffsetMs: session.webcam.timeOffsetMs,
			hideOverlayCursorByDefault: session.hideEditorOverlayCursorByDefault,
		});

		console.log(
			`[PERF:RENDERER] Background Stop Sequence: COMPLETED in ${(performance.now() - stopStart).toFixed(2)}ms`,
		);
	} catch (bgError) {
		console.error("Error in background finalization:", bgError);
	} finally {
		// After the background work is done we can safely close the HUD window to
		// release hardware and resources.
		console.log("[useScreenRecorder] All background tasks finished");
		releaseRecorderAfterRecording(session, finalPath);
	}
}

/** Publishes the webcam of a finished browser recording, then releases the recorder. */
export async function publishBrowserWebcamInBackground(
	session: RecorderSession,
	finalVideoPath: string,
) {
	const { webcam } = session;
	const webcamPath = webcam.pendingPathPromise
		? await webcam.pendingPathPromise
		: webcam.resolvedPath;

	try {
		if (webcamPath) {
			await window.electronAPI.setCurrentRecordingSession({
				videoPath: finalVideoPath,
				webcamPath,
				timeOffsetMs: webcam.timeOffsetMs,
				hideOverlayCursorByDefault: session.hideEditorOverlayCursorByDefault,
			});
		}
	} finally {
		// After all background tasks are done (webcam),
		// we can safely close the HUD window to release hardware and resources.
		console.log("[useScreenRecorder:browser] All background tasks finished");
		releaseRecorderAfterRecording(session, finalVideoPath);
	}
}
