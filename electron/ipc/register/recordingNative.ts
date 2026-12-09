import fs from "node:fs/promises";
import { dialog, shell } from "electron";
import type { InvokeResult } from "../../../shared/ipc/contract";
import { beginHudCaptureProtection } from "../../hudOverlayCaptureProtection";
import { getHudOverlayWindow } from "../../hudOverlayState";
import { ipcState, setCurrentRecordingSession } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type {
	NativeMacRecordingOptions,
	RecordingStateControl,
	SelectedSource,
} from "../../ipcCore/types";
import { getTelemetryPathForVideo } from "../../ipcCore/utils";
import { rememberApprovedLocalReadPath } from "../project/manager";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import { getRecordingDiagnosticsPath } from "../recording/diagnostics";
import {
	createHudCrashRecoveryDeps,
	createStartTracker,
	stopRecordingWhenHudGoes,
} from "../recording/hudCrashRecovery";
import { nativeCaptureSession } from "../recording/nativeCaptureSession";
import { bringSelectedWindowForward } from "./sources";

async function reportRecordingRecoveredAfterHudCrash(
	result: { success: boolean; path?: string; message?: string; error?: string },
	reason: string,
) {
	if (result.success && result.path) {
		const { response } = await dialog.showMessageBox({
			type: "warning",
			title: "Recording Stopped",
			message: "The recording controls stopped working, so Framelo saved the recording.",
			detail: `The recording was stopped and saved to:\n${result.path}\n\n(Renderer exit reason: ${reason})`,
			buttons: ["Show in Finder", "OK"],
			defaultId: 0,
			cancelId: 1,
		});
		if (response === 0) {
			// Finder should show the finished file, with its audio mix in place.
			await backgroundAudioMixer.finish(result.path);
			shell.showItemInFolder(result.path);
		}
		return;
	}
	await dialog.showMessageBox({
		type: "error",
		title: "Recording Stopped",
		message:
			"The recording controls stopped working, and Framelo could not save the recording.",
		detail: `${result.error ?? result.message ?? "Unknown error"}\n\n(Renderer exit reason: ${reason})`,
	});
}

/** Starts the helper with the HUD protected and the recorded window in front. */
async function startNativeCapture(source: SelectedSource, options?: NativeMacRecordingOptions) {
	// Protect the HUD at the capture boundary, before the renderer publishes recording state.
	beginHudCaptureProtection();
	const visibleWindowBounds = source.id?.startsWith("window:")
		? await bringSelectedWindowForward(source)
		: null;
	return nativeCaptureSession.start(source, options, visibleWindowBounds);
}

async function stopNativeCapture() {
	const start = Date.now();
	console.log("[PERF:MAIN] Handler: stop-native-screen-recording: STARTED");
	try {
		return await nativeCaptureSession.stop();
	} finally {
		console.log(
			`[PERF:MAIN] Handler: stop-native-screen-recording: COMPLETED in ${Date.now() - start}ms`,
		);
	}
}

async function recoverNativeScreenRecording() {
	const recovered = await nativeCaptureSession.recover();
	if (recovered) {
		return recovered;
	}

	return {
		success: false,
		message: "No recoverable native macOS recording output was found.",
	};
}

async function confirmKeepInterruptedRecording() {
	const { response } = await dialog.showMessageBox({
		type: "question",
		title: "Recording window closed",
		message: "The window you were recording is no longer available.",
		detail: "Keep what you recorded so far and open it in the editor, or discard it?",
		buttons: ["Keep Recording", "Discard"],
		defaultId: 0,
		cancelId: 0,
	});
	return response === 0;
}

async function recoverWithoutHud(showRecovered?: () => Promise<unknown>) {
	const result: InvokeResult<"recover-native-screen-recording"> | null =
		await nativeCaptureSession.recover();
	if (!result?.success || !result.path) return;
	await rememberApprovedLocalReadPath(result.path);
	await rememberApprovedLocalReadPath(result.webcamPath ?? null);
	setCurrentRecordingSession({
		videoPath: result.path,
		webcamPath: result.webcamPath,
		timeOffsetMs: result.webcamTimeOffsetMs,
	});
	await showRecovered?.();
}

/** The ScreenCaptureKit capture: start, stop, pause, recovery and discard. */
export function registerNativeCaptureHandlers(
	recordingState: RecordingStateControl,
	onPause?: (paused: boolean) => void,
	showRecovered?: () => Promise<unknown>,
) {
	nativeCaptureSession.onInterrupted(() => {
		recordingState.setRecordingState(false);
		const hud = getHudOverlayWindow();
		if (
			hud &&
			!hud.webContents.isDestroyed() &&
			!hud.webContents.isCrashed() &&
			!hud.webContents.isLoadingMainFrame?.()
		) {
			return;
		}
		void recoverWithoutHud(showRecovered).catch((error) =>
			console.warn("Could not present recovered recording", error),
		);
	});
	const setPaused = async (paused: boolean) => {
		const result = await nativeCaptureSession.setPaused(paused);
		if (result.success) onPause?.(paused);
		return result;
	};
	let lastStopEndedUserRecording = false;
	let stoppedCountdownPath: string | null = null;
	// Every start-native-screen-recording call still running, so recovery can wait for them.
	const starts = createStartTracker();
	const hudCrashRecoveryDeps = createHudCrashRecoveryDeps({
		captureState: () => ({
			nativeActive: nativeCaptureSession.active,
			nativeStopRequested: nativeCaptureSession.stopRequested,
			userRecording: recordingState.isUserRecording(),
		}),
		startSettled: starts.settled,
		stopNativeScreenRecording,
		stoppedCountdownPath: () => stoppedCountdownPath,
		clearStoppedCountdownPath: () => {
			stoppedCountdownPath = null;
		},
		fileExists: (filePath) =>
			fs.access(filePath).then(
				() => true,
				() => false,
			),
		deleteFile: (filePath) => fs.rm(filePath, { force: true }),
		discardAudioMix: (videoPath) => backgroundAudioMixer.discard(videoPath),
		telemetryPathFor: getTelemetryPathForVideo,
		diagnosticsPathFor: getRecordingDiagnosticsPath,
		setRecordingState: recordingState.setRecordingState,
		reportRecovered: reportRecordingRecoveredAfterHudCrash,
	});

	ipc.handle(
		"start-native-screen-recording",
		starts.track(async (event, source: SelectedSource, options?: NativeMacRecordingOptions) => {
			// If this renderer dies mid-recording, nothing else can press Stop (#1139).
			stopRecordingWhenHudGoes(event.sender, hudCrashRecoveryDeps);
			stoppedCountdownPath = null;
			return startNativeCapture(source, options);
		}),
	);

	function stopNativeScreenRecording() {
		// The renderer leaves the recording state only after this stop, so this tells a
		// recording from a countdown capture the renderer may still have to delete.
		lastStopEndedUserRecording = recordingState.isUserRecording();
		return stopNativeCapture();
	}
	ipc.handle("stop-native-screen-recording", async () => {
		const stopped = await stopNativeScreenRecording();
		// A countdown the renderer stopped is deleted by it next; remember it in case the
		// renderer dies before that (HUD crash recovery discards it then).
		if (stopped.success && "path" in stopped && stopped.path && !lastStopEndedUserRecording) {
			stoppedCountdownPath = stopped.path;
		}
		return stopped;
	});

	// Export and other readers of a just-stopped recording wait for its background mix.
	ipc.handle("wait-for-recording-audio-mix", async (_event, videoPath: unknown) => {
		if (typeof videoPath !== "string" || videoPath.length === 0) {
			return { success: true, status: null };
		}
		return { success: true, status: await backgroundAudioMixer.waitForMix(videoPath) };
	});

	ipc.handle("recover-native-screen-recording", recoverNativeScreenRecording);

	ipc.handle("discard-native-screen-recording", async () => {
		try {
			return { success: await nativeCaptureSession.discard() };
		} catch (error) {
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("confirm-keep-interrupted-recording", confirmKeepInterruptedRecording);
	ipc.handle("pause-native-screen-recording", () => setPaused(true));
	ipc.handle("resume-native-screen-recording", () => setPaused(false));

	ipc.handle("get-last-native-capture-diagnostics", async () => {
		return { success: true, diagnostics: ipcState.lastNativeCaptureDiagnostics };
	});
}
