import { ipcState } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type { CursorTelemetryPoint } from "../../ipcCore/types";
import { normalizeVideoSourcePath } from "../../ipcCore/utils";
import { resumeWindowBoundsCapture, suspendWindowBoundsCapture } from "../cursor/bounds";
import { cursorCaptureSession } from "../cursor/captureSession";
import { readKeystrokeTelemetry } from "../cursor/keystrokes";
import {
	loadCursorTelemetry,
	pauseCursorCaptureAtBoundary,
	replaceCursorTelemetrySamples,
	sampleCursorPoint,
	startCursorSampling,
} from "../cursor/telemetry";

import { configureTrackedWindowStream } from "../cursor/trackedWindowStream";
import { nativeCaptureSession } from "../recording/nativeCaptureSession";

function normalizeRendererTimestampMs(value: unknown) {
	const nowMs = Date.now();
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return nowMs;
	}

	return Math.min(Math.max(0, Math.round(value)), nowMs);
}

/** Cursor and keystroke telemetry: pausing its capture, and reading or saving it per video. */
export function registerRecordingTelemetryHandlers() {
	configureTrackedWindowStream(() => {
		const stream = nativeCaptureSession.process?.stdout;
		return stream
			? { stream, initialOutput: nativeCaptureSession.latestWindowBoundsOutput }
			: null;
	});
	ipc.handle("pause-cursor-capture", (_, pausedAtMs?: unknown) => {
		pauseCursorCaptureAtBoundary(normalizeRendererTimestampMs(pausedAtMs));
		// Paused spans are cut from both the video and the telemetry clock, so
		// sampling or polling window bounds during a pause only burns CPU.
		cursorCaptureSession.stopSampling();
		suspendWindowBoundsCapture();
		return { success: true };
	});

	ipc.handle("resume-cursor-capture", async (_, resumedAtMs?: unknown) => {
		cursorCaptureSession.resume(normalizeRendererTimestampMs(resumedAtMs));
		if (cursorCaptureSession.active) {
			// Give the first sample after the pause fresh window bounds if they come quickly.
			await Promise.race([
				resumeWindowBoundsCapture(),
				new Promise<void>((resolve) => setTimeout(resolve, 500)),
			]);
		}
		if (cursorCaptureSession.paused) {
			return { success: true };
		}
		sampleCursorPoint();
		if (cursorCaptureSession.active) {
			startCursorSampling();
		}
		return { success: true };
	});

	ipc.handle("get-keystroke-telemetry", async (_, videoPath?: string) => {
		const targetVideoPath = normalizeVideoSourcePath(videoPath ?? ipcState.currentVideoPath);
		if (!targetVideoPath) {
			return { success: true, events: [] };
		}

		try {
			return { success: true, events: await readKeystrokeTelemetry(targetVideoPath) };
		} catch (error) {
			console.error("Failed to load keystroke telemetry:", error);
			return {
				success: false,
				message: "Failed to load keystroke telemetry",
				error: String(error),
				events: [],
			};
		}
	});

	ipc.handle("get-cursor-telemetry", async (_, videoPath?: string) => {
		const targetVideoPath = normalizeVideoSourcePath(videoPath ?? ipcState.currentVideoPath);
		if (!targetVideoPath) {
			return { success: true, samples: [] };
		}

		try {
			return await loadCursorTelemetry(targetVideoPath);
		} catch (error) {
			console.error("Failed to load cursor telemetry:", error);
			return {
				success: false,
				message: "Failed to load cursor telemetry",
				error: String(error),
				samples: [],
			};
		}
	});

	ipc.handle(
		"set-cursor-telemetry",
		async (_, videoPath: string | undefined, samples: CursorTelemetryPoint[]) => {
			const targetVideoPath = normalizeVideoSourcePath(
				videoPath ?? ipcState.currentVideoPath,
			);
			if (!targetVideoPath) {
				return {
					success: false,
					samples: [],
					message: "No video path available for cursor telemetry",
					error: "Missing video path",
				};
			}

			try {
				const normalizedSamples = await replaceCursorTelemetrySamples(
					targetVideoPath,
					samples,
				);
				return { success: true, samples: normalizedSamples };
			} catch (error) {
				console.error("Failed to save cursor telemetry:", error);
				return {
					success: false,
					samples: [],
					message: "Failed to save cursor telemetry",
					error: String(error),
				};
			}
		},
	);
}
