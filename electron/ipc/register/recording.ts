import { BrowserWindow } from "electron";
import { RECORD_KEYSTROKES_SETTING } from "../../../src/lib/keystrokes";
import { readAppSetting } from "../../appSettingsStore";
import { ipcState } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type { RecordingStateControl } from "../../ipcCore/types";
import { hideAreaRecordingBorder, showAreaRecordingBorder } from "../../windows";
import { startWindowBoundsCapture } from "../cursor/bounds";
import { cursorCaptureSession } from "../cursor/captureSession";
import { startKeystrokeCapture } from "../cursor/keystrokes";
import { startNativeCursorMonitor } from "../cursor/monitor";
import { sampleCursorPoint, startCursorSampling } from "../cursor/telemetry";
import { getValidatedLastCaptureArea, selectLastCaptureArea } from "../recording/lastArea";
import { nativeCaptureSession } from "../recording/nativeCaptureSession";
import { stopCursorRecordingResources, watchRecordingRenderer } from "../recording/sessionTeardown";
import { getSourceArea } from "../sourceArea";
import { registerRecordingFileHandlers } from "./recordingFiles";
import { registerNativeCaptureHandlers } from "./recordingNative";
import { registerRecordingSidecarHandlers } from "./recordingSidecars";
import { registerRecordingTelemetryHandlers } from "./recordingTelemetry";

function broadcastRecordingState(
	recording: boolean,
	onRecordingStateChange?: (recording: boolean) => void,
) {
	const source = ipcState.selectedSource || { name: "Screen" };
	const recordingArea = recording ? getSourceArea(ipcState.selectedSource) : null;
	if (recordingArea) {
		showAreaRecordingBorder(recordingArea);
	} else {
		hideAreaRecordingBorder();
	}
	BrowserWindow.getAllWindows().forEach((window) => {
		if (!window.isDestroyed() && !window.webContents.isCrashed?.()) {
			ipc.send(window.webContents, "recording-state-changed", {
				recording,
				sourceName: source.name,
			});
		}
	});

	if (onRecordingStateChange) {
		onRecordingStateChange(recording);
	}
}

/** Starts cursor, window-bounds and keystroke capture on the video's clock. */
function startRecordingTelemetry(startedAtMs: unknown) {
	cursorCaptureSession.stopSampling();
	startWindowBoundsCapture();
	// The renderer already knows the video epoch. IPC delivery and sidecar
	// setup can finish later; keep those delays out of the cursor clock.
	const nowMs = Date.now();
	const epochMs =
		typeof startedAtMs === "number" && Number.isFinite(startedAtMs) && startedAtMs > 0
			? Math.min(Math.round(startedAtMs), nowMs)
			: nowMs;
	cursorCaptureSession.begin(epochMs);
	// Opt-in; read before the native monitor starts so it knows whether to tap keys.
	startKeystrokeCapture(readAppSetting(RECORD_KEYSTROKES_SETTING) === true);
	void startNativeCursorMonitor();
	sampleCursorPoint();
	startCursorSampling();
}

/** set-recording-state: the recording the renderer shows, and the samplers that follow it. */
function registerRecordingStateHandlers(
	onRecordingStateChange?: (recording: boolean) => void,
): RecordingStateControl {
	let userRecordingActive = false;

	// The renderer that started the recording owns its normal stop. If it crashes
	// or closes mid-recording, nothing would ever stop the main-process samplers
	// and helpers, so tear them down here.
	let stopWatchingRecordingRenderer: (() => void) | null = null;
	const releaseRecordingRenderer = () => {
		stopWatchingRecordingRenderer?.();
		stopWatchingRecordingRenderer = null;
	};
	const handleRecordingRendererLost = (reason: string) => {
		stopWatchingRecordingRenderer = null;
		if (!cursorCaptureSession.active && !nativeCaptureSession.active) {
			return;
		}

		console.warn(`[recording] Recording renderer lost (${reason}); stopping capture`);
		stopCursorRecordingResources();
		userRecordingActive = false;
		broadcastRecordingState(false, onRecordingStateChange);
	};

	function setRecordingState(recording: boolean, startedAtMs?: unknown) {
		userRecordingActive = recording;
		releaseRecordingRenderer();
		if (recording) {
			startRecordingTelemetry(startedAtMs);
		} else {
			stopCursorRecordingResources();
		}

		broadcastRecordingState(recording, onRecordingStateChange);
	}
	ipc.handle("set-recording-state", (event, recording: boolean, startedAtMs?: unknown) => {
		setRecordingState(recording, startedAtMs);
		if (recording && !nativeCaptureSession.active) {
			// Browser captures still need sampler cleanup; native captures are watched
			// from the start boundary and finalized by hudCrashRecovery.
			stopWatchingRecordingRenderer = watchRecordingRenderer(
				event.sender,
				handleRecordingRendererLost,
			);
		}
	});

	return { isUserRecording: () => userRecordingActive, setRecordingState };
}

export function registerRecordingHandlers(
	onRecordingStateChange?: (recording: boolean) => void,
	onPause?: (paused: boolean) => void,
	showRecovered?: () => Promise<unknown>,
) {
	ipc.handle("get-last-capture-area", getValidatedLastCaptureArea);
	ipc.handle("select-last-capture-area", selectLastCaptureArea);
	const recordingState = registerRecordingStateHandlers(onRecordingStateChange);
	registerNativeCaptureHandlers(recordingState, onPause, showRecovered);
	registerRecordingSidecarHandlers();
	registerRecordingFileHandlers();
	registerRecordingTelemetryHandlers();
}
