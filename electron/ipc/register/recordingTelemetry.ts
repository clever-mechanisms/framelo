import fs from "node:fs/promises";
import { ipcState } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type { CursorTelemetryPoint } from "../../ipcCore/types";
import {
	getTelemetryPathForVideo,
	normalizeVideoSourcePath,
	parseJsonWithByteOrderMark,
} from "../../ipcCore/utils";
import { resumeWindowBoundsCapture, suspendWindowBoundsCapture } from "../cursor/bounds";
import { cursorCaptureSession } from "../cursor/captureSession";
import { readKeystrokeTelemetry } from "../cursor/keystrokes";
import {
	normalizeCursorTelemetrySamples,
	pauseCursorCaptureAtBoundary,
	sampleCursorPoint,
	startCursorSampling,
	writeCursorTelemetry,
} from "../cursor/telemetry";

function normalizeRendererTimestampMs(value: unknown) {
	const nowMs = Date.now();
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return nowMs;
	}

	return Math.min(Math.max(0, Math.round(value)), nowMs);
}

/** Cursor and keystroke telemetry: pausing its capture, and reading or saving it per video. */
export function registerRecordingTelemetryHandlers() {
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

		const telemetryPath = getTelemetryPathForVideo(targetVideoPath);
		try {
			const content = await fs.readFile(telemetryPath, "utf-8");
			const parsed = parseJsonWithByteOrderMark<unknown>(content);
			const samples = normalizeCursorTelemetrySamples(parsed);

			return { success: true, samples };
		} catch (error) {
			const nodeError = error as NodeJS.ErrnoException;
			if (nodeError.code === "ENOENT") {
				return { success: true, samples: [] };
			}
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
				const normalizedSamples = await writeCursorTelemetry(targetVideoPath, samples);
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
