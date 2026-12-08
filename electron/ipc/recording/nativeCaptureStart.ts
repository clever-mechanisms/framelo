import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { desktopCapturer, dialog, shell, systemPreferences } from "electron";
import type { NativeMacRecordingOptions, SelectedSource, WindowBounds } from "../../ipcCore/types";
import { getMacPrivacySettingsUrl, getRecordingsDir } from "../../ipcCore/utils";
import {
	ensureNativeCaptureHelperBinary,
	getNativeCaptureHelperBinaryPath,
} from "../paths/binaries";
import { recordNativeCaptureDiagnostics } from "./diagnostics";
import { getFileSizeIfPresent } from "./mediaProbe";
import {
	buildNativeCaptureConfig,
	getNativeCaptureOutputs,
	isOwnAppWindowSource,
} from "./nativeCaptureConfig";
import type {
	NativeCaptureOutputs,
	NativeCaptureSessionControl as NativeCaptureSession,
} from "./nativeCaptureTypes";
import { parseNativeWebcamOutput } from "./nativeWebcam";
import { clearCaptureMarker, writeCaptureMarker } from "./unfinishedRecordings";

export type NativeCaptureStartResult = {
	success: boolean;
	message?: string;
	error?: string;
	userNotified?: boolean;
	captureStartedAtMs?: number;
	microphoneFallbackRequired?: boolean;
	nativeWebcam?: boolean;
};

function killCaptureProcess(captureProcess: ChildProcessWithoutNullStreams | null) {
	try {
		captureProcess?.kill();
	} catch {
		// ignore cleanup failures
	}
}

/**
 * Engages the macOS permission grants for this process tree before the helper spawns,
 * so the child inherits them.
 */
async function warmUpNativeCapturePermissions(options?: NativeMacRecordingOptions) {
	// Warm up TCC: trigger an Electron-level screen capture API call so macOS
	// activates the screen-recording grant for this process tree before the
	// native helper binary spawns and calls SCStream.startCapture().
	// Enumeration alone engages TCC; requesting any thumbnail makes macOS
	// wait for a display frame that times out after ~3s on every start.
	try {
		await desktopCapturer.getSources({
			types: ["screen"],
			thumbnailSize: { width: 0, height: 0 },
		});
	} catch {
		// non-fatal – the helper will report its own TCC status
	}

	// Ensure microphone TCC is granted for this process tree when mic capture
	// is requested, so the child helper inherits the grant.
	if (options?.capturesMicrophone) {
		const micStatus = systemPreferences.getMediaAccessStatus("microphone");
		if (micStatus !== "granted") {
			await systemPreferences.askForMediaAccess("microphone");
		}
	}
}

function isMicrophoneUnavailableNatively(helperOutput: string) {
	return (
		helperOutput.includes("MICROPHONE_CAPTURE_UNAVAILABLE") ||
		helperOutput.includes("MICROPHONE_DEVICE_UNAVAILABLE") ||
		helperOutput.includes("MICROPHONE_DEVICE:unavailable")
	);
}

/** Everything the helper needs to start, worked out before it spawns. */
export type NativeCaptureLaunch = {
	recordingsDir: string;
	helperPath: string;
	outputs: NativeCaptureOutputs;
	config: Record<string, unknown>;
};

/** Reads what the helper reported at start, records the diagnostics and builds the result. */
export function finishNativeCaptureStart(
	session: NativeCaptureSession,
	source: SelectedSource,
	options: NativeMacRecordingOptions | undefined,
	{ config, helperPath, outputs }: NativeCaptureLaunch,
	captureStartedAtMs: number,
): NativeCaptureStartResult {
	// If the native helper reported MICROPHONE_CAPTURE_UNAVAILABLE (API missing)
	// or MICROPHONE_DEVICE_UNAVAILABLE (requested device could not be matched),
	// it started capture without a microphone.  Clear the mic path so the
	// renderer can fall back to a browser-side sidecar recording, which
	// selects the microphone by its exact Chromium deviceId.
	//
	// The stderr markers can land after `waitForNativeCaptureStart` resolves, so
	// also read the ordered stdout marker the helper prints before "Recording
	// started".  That guarantees the unavailable status is visible here.
	const micUnavailableNatively = isMicrophoneUnavailableNatively(session.output);
	if (micUnavailableNatively) {
		session.dropMicrophone();
	}

	recordNativeCaptureDiagnostics({
		backend: "mac-screencapturekit",
		phase: "start",
		sourceId: source?.id ?? null,
		sourceType: source?.sourceType ?? "unknown",
		displayId: typeof config.displayId === "number" ? config.displayId : null,
		helperPath,
		outputPath: outputs.outputPath,
		systemAudioPath: outputs.systemAudioOutputPath,
		microphonePath: session.microphonePath,
		processOutput: session.output.trim() || undefined,
	});
	const webcam = parseNativeWebcamOutput(session.output);
	if (options?.captureWebcam && !webcam.started) {
		console.warn(
			"[start-native] Native webcam unavailable; the renderer records it:",
			webcam.unavailableReason,
		);
	}
	return {
		success: true,
		captureStartedAtMs,
		microphoneFallbackRequired: micUnavailableNatively,
		nativeWebcam: Boolean(options?.captureWebcam && webcam.started),
	};
}

/**
 * Works out the helper's outputs and config and writes the crash-recovery marker, or
 * refuses the source. The session spawns the helper from this.
 */
export async function prepareNativeScreenCapture(
	source: SelectedSource,
	options: NativeMacRecordingOptions | undefined,
	visibleWindowBounds: WindowBounds | null,
): Promise<NativeCaptureLaunch | { refused: NativeCaptureStartResult }> {
	const recordingsDir = await getRecordingsDir();
	await warmUpNativeCapturePermissions(options);

	if (isOwnAppWindowSource(source)) {
		return {
			refused: {
				success: false,
				message: "Cannot record Framelo windows. Please select another app window.",
			},
		};
	}

	const helperPath = await ensureNativeCaptureHelperBinary();
	const outputs = getNativeCaptureOutputs(recordingsDir, Date.now(), options);
	const config = buildNativeCaptureConfig(source, options, outputs, visibleWindowBounds);

	// Left behind only if the app or helper dies before the stop finalizes the
	// recording; the next launch then offers to recover it.
	await writeCaptureMarker({
		videoPath: outputs.outputPath,
		systemAudioPath: outputs.systemAudioOutputPath,
		microphonePath: outputs.microphoneOutputPath,
		webcamPath: outputs.webcamOutputPath,
	}).catch((error) => {
		console.warn("[start-native] Failed to write the capture marker:", error);
	});
	return { recordingsDir, helperPath, outputs, config };
}

type PermissionPrompt = {
	title: string;
	message: string;
	detail: string;
	pane: "screen" | "microphone";
	failureMessage: string;
};

const SCREEN_PERMISSION_PROMPT: PermissionPrompt = {
	title: "Screen Recording Permission Required",
	message: "Framelo needs screen recording permission to capture your screen.",
	detail: "Please open System Settings > Privacy & Security > Screen Recording, make sure Framelo is toggled ON, then try recording again.",
	pane: "screen",
	failureMessage:
		"Screen recording permission not granted. Please allow access in System Settings and restart the app.",
};

const MICROPHONE_PERMISSION_PROMPT: PermissionPrompt = {
	title: "Microphone Permission Required",
	message: "Framelo needs microphone permission to record audio.",
	detail: "Please open System Settings > Privacy & Security > Microphone, make sure Framelo is toggled ON, then try recording again.",
	pane: "microphone",
	failureMessage: "Microphone permission not granted. Please allow access in System Settings.",
};

/** The permission a failed start was refused, if the helper's error names one. */
function getStartPermissionPrompt(errorText: string): PermissionPrompt | null {
	if (
		errorText.includes("declined TCC") ||
		errorText.includes("declined TCCs") ||
		errorText.includes("SCREEN_RECORDING_PERMISSION_DENIED")
	) {
		return SCREEN_PERMISSION_PROMPT;
	}
	if (errorText.includes("MICROPHONE_PERMISSION_DENIED")) {
		return MICROPHONE_PERMISSION_PROMPT;
	}
	return null;
}

async function showPermissionPrompt(prompt: PermissionPrompt) {
	const { response } = await dialog.showMessageBox({
		type: "warning",
		title: prompt.title,
		message: prompt.message,
		detail: prompt.detail,
		buttons: ["Open System Settings", "Cancel"],
		defaultId: 0,
		cancelId: 1,
	});
	if (response === 0) {
		await shell.openExternal(getMacPrivacySettingsUrl(prompt.pane));
	}
}

/** Cleans up after a start that threw, explaining a missing permission when that was why. */
export async function handleNativeCaptureStartFailure(
	session: NativeCaptureSession,
	error: unknown,
	source: SelectedSource,
	captProc: ChildProcessWithoutNullStreams | null,
): Promise<NativeCaptureStartResult> {
	console.error("Failed to start native ScreenCaptureKit recording:", error);
	const errorStr = String(error);
	// The capture never started, so there is nothing to recover later.
	if (session.targetPath) {
		void clearCaptureMarker(session.targetPath).catch(() => undefined);
	}

	// Detect TCC (permission) errors and show a helpful dialog
	const prompt = getStartPermissionPrompt(errorStr);
	if (prompt) {
		await showPermissionPrompt(prompt);
		killCaptureProcess(captProc);
		session.reset();
		return { success: false, message: prompt.failureMessage, userNotified: true };
	}

	recordNativeCaptureDiagnostics({
		backend: "mac-screencapturekit",
		phase: "start",
		sourceId: source?.id ?? null,
		sourceType: source?.sourceType ?? "unknown",
		helperPath: getNativeCaptureHelperBinaryPath(),
		outputPath: session.targetPath,
		systemAudioPath: session.systemAudioPath,
		microphonePath: session.microphonePath,
		processOutput: session.output.trim() || undefined,
		fileSizeBytes: await getFileSizeIfPresent(session.targetPath),
		error: String(error),
	});
	killCaptureProcess(captProc);
	session.reset();
	return {
		success: false,
		message: "Failed to start native ScreenCaptureKit recording",
		error: String(error),
	};
}
