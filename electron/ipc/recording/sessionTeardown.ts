import type { WebContents } from "electron";
import { stopWindowBoundsCapture } from "../cursor/bounds";
import { cursorCaptureSession } from "../cursor/captureSession";
import { stopKeystrokeCapture } from "../cursor/keystrokes";
import { stopNativeCursorMonitor } from "../cursor/monitor";
import { snapshotCursorTelemetryForPersistence } from "../cursor/telemetry";

/**
 * Stops every main-process resource that runs while cursor telemetry is recorded
 * (sampler, window bounds polling, native cursor monitor, keystrokes) and
 * keeps the samples for persistence. Safe to call repeatedly.
 */
export function stopCursorRecordingResources() {
	cursorCaptureSession.end();
	stopWindowBoundsCapture();
	stopNativeCursorMonitor();
	cursorCaptureSession.resetClock();
	snapshotCursorTelemetryForPersistence();
	stopKeystrokeCapture();
	cursorCaptureSession.clearSamples();
}

/**
 * Calls `onLost` once if the renderer that owns the recording crashes or is destroyed.
 * Hiding its window does not count. Returns a function that stops watching.
 */
export function watchRecordingRenderer(
	webContents: WebContents,
	onLost: (reason: string) => void,
): () => void {
	let active = true;
	const dispose = () => {
		if (!active) return;
		active = false;
		webContents.off("render-process-gone", onRenderProcessGone);
		webContents.off("destroyed", onDestroyed);
	};
	const lose = (reason: string) => {
		if (!active) return;
		dispose();
		onLost(reason);
	};
	const onRenderProcessGone = (_event: unknown, details: { reason: string }) => {
		lose(`render-process-gone: ${details.reason}`);
	};
	const onDestroyed = () => {
		lose("destroyed");
	};

	webContents.on("render-process-gone", onRenderProcessGone);
	webContents.once("destroyed", onDestroyed);
	return dispose;
}
