import fs from "node:fs/promises";
import { ipcState, setLastNativeCaptureDiagnostics } from "../../ipcCore/state";
import type { NativeCaptureDiagnostics } from "../../ipcCore/types";
import { parseJsonWithByteOrderMark } from "../../ipcCore/utils";
import { getCompanionAudioStartDelayMs } from "./companionAudio";
import { probeMediaDurationSeconds, probeVideoStreamDuration } from "./mediaProbe";

/**
 * Capture diagnostics: the last native capture state kept for the renderer, the
 * microphone chunk timing summary, and the per-recording `.recording-diagnostics.json` log.
 */

export type MicrophoneChunkTimingEvent = {
	index: number;
	size: number;
	elapsedMs: number;
	deltaMs: number | null;
	recordedElapsedMs?: number;
	recordedDeltaMs?: number | null;
};

export type MicrophonePauseInterval = {
	startElapsedMs: number;
	endElapsedMs?: number;
	durationMs?: number;
};

export type RecordingDiagnosticsSnapshot = {
	backend: NativeCaptureDiagnostics["backend"];
	phase: `${NativeCaptureDiagnostics["phase"]}` | "mic-sidecar";
	expectedDurationMs?: number | null;
	outputPath?: string | null;
	systemAudioPath?: string | null;
	microphonePath?: string | null;
	processOutput?: string;
	error?: string;
	details?: Record<string, unknown>;
};

type RecordingDiagnosticsLog = {
	version: 1;
	createdAt: string;
	updatedAt: string;
	videoPath: string;
	diagnosticsPath: string;
	events: unknown[];
	latest?: unknown;
};

export function recordNativeCaptureDiagnostics(
	diagnostics: Omit<NativeCaptureDiagnostics, "timestamp">,
) {
	setLastNativeCaptureDiagnostics({
		timestamp: new Date().toISOString(),
		...diagnostics,
	});

	return ipcState.lastNativeCaptureDiagnostics;
}

function getFiniteNonNegativeNumber(value: unknown) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function summarizeMicrophoneChunkTiming(
	chunkEvents: MicrophoneChunkTimingEvent[] | null | undefined,
	pauseIntervals: MicrophonePauseInterval[] | null | undefined = [],
	timesliceMs = 250,
) {
	const normalizedTimesliceMs =
		Number.isFinite(timesliceMs) && timesliceMs > 0 ? Math.round(timesliceMs) : 250;
	const thresholdMs = Math.max(600, Math.round(normalizedTimesliceMs * 2.5));
	const events = Array.isArray(chunkEvents) ? chunkEvents : [];
	const pauses = Array.isArray(pauseIntervals) ? pauseIntervals : [];
	const pausedDurationMs = pauses.reduce((total, interval) => {
		const durationMs = getFiniteNonNegativeNumber(interval.durationMs);
		return durationMs === null ? total : total + Math.round(durationMs);
	}, 0);

	const wallClockGaps = events
		.filter((event) => (event.deltaMs ?? 0) > thresholdMs)
		.map((event) => ({
			index: event.index,
			deltaMs: Math.round(event.deltaMs ?? 0),
			elapsedMs: Math.round(event.elapsedMs),
		}));
	const recordedGaps = events
		.filter((event) => {
			const recordedDeltaMs =
				getFiniteNonNegativeNumber(event.recordedDeltaMs) ?? event.deltaMs ?? 0;
			return recordedDeltaMs > thresholdMs;
		})
		.map((event) => ({
			index: event.index,
			deltaMs: Math.round(
				getFiniteNonNegativeNumber(event.recordedDeltaMs) ?? event.deltaMs ?? 0,
			),
			recordedElapsedMs: Math.round(event.recordedElapsedMs ?? event.elapsedMs),
		}));
	const maxWallClockDeltaMs = events.reduce(
		(maxDeltaMs, event) => Math.max(maxDeltaMs, event.deltaMs ?? 0),
		0,
	);
	const maxRecordedDeltaMs = events.reduce((maxDeltaMs, event) => {
		const recordedDeltaMs =
			getFiniteNonNegativeNumber(event.recordedDeltaMs) ?? event.deltaMs ?? 0;
		return Math.max(maxDeltaMs, recordedDeltaMs);
	}, 0);
	let status: "ok" | "needs-review" | "pause-accounted" = "ok";
	if (recordedGaps.length > 0) {
		status = "needs-review";
	} else if (wallClockGaps.length > 0 && pausedDurationMs > 0) {
		status = "pause-accounted";
	}

	return {
		status,
		timesliceMs: normalizedTimesliceMs,
		thresholdMs,
		eventCount: events.length,
		pauseIntervalCount: pauses.length,
		pausedDurationMs,
		maxWallClockDeltaMs: Math.round(maxWallClockDeltaMs),
		maxRecordedDeltaMs: Math.round(maxRecordedDeltaMs),
		wallClockGapCount: wallClockGaps.length,
		recordedGapCount: recordedGaps.length,
		wallClockGaps: wallClockGaps.slice(0, 10),
		recordedGaps: recordedGaps.slice(0, 10),
	};
}

export function getRecordingDiagnosticsPath(videoPath: string) {
	return `${videoPath.replace(/\.[^.]+$/u, "")}.recording-diagnostics.json`;
}

function truncateDiagnosticsText(value: string | undefined, maxLength = 12000) {
	if (!value || value.length <= maxLength) {
		return value;
	}

	return `${value.slice(-maxLength)}\n[framelo: truncated to last ${maxLength} chars]`;
}

async function describeMediaFile(filePath: string | null | undefined) {
	if (!filePath) {
		return null;
	}

	try {
		const stat = await fs.stat(filePath);
		if (!stat.isFile()) {
			return {
				path: filePath,
				exists: false,
			};
		}

		return {
			path: filePath,
			exists: true,
			sizeBytes: stat.size,
			containerDurationSeconds: await probeMediaDurationSeconds(filePath),
		};
	} catch {
		return {
			path: filePath,
			exists: false,
		};
	}
}

async function describeVideoFile(filePath: string | null | undefined) {
	const media = await describeMediaFile(filePath);
	if (!media?.exists || !filePath) {
		return media;
	}

	return {
		...media,
		stream: await probeVideoStreamDuration(filePath),
	};
}

async function describeAudioFile(filePath: string | null | undefined) {
	const media = await describeMediaFile(filePath);
	if (!media?.exists || !filePath) {
		return media;
	}

	const startDelayMs = await getCompanionAudioStartDelayMs(filePath);
	return {
		...media,
		startDelayMs,
	};
}

export async function writeRecordingDiagnosticsSnapshot(
	videoPath: string,
	snapshot: RecordingDiagnosticsSnapshot,
) {
	const diagnosticsPath = getRecordingDiagnosticsPath(videoPath);
	const now = new Date().toISOString();
	let existing: RecordingDiagnosticsLog | null = null;

	try {
		const raw = await fs.readFile(diagnosticsPath, "utf8");
		const parsed = parseJsonWithByteOrderMark<RecordingDiagnosticsLog | null>(raw);
		if (parsed?.version === 1 && Array.isArray(parsed.events)) {
			existing = parsed;
		}
	} catch {
		// First diagnostics event for this recording.
	}

	const event = {
		timestamp: now,
		...snapshot,
		processOutput: truncateDiagnosticsText(snapshot.processOutput),
		media: {
			video: await describeVideoFile(videoPath),
			systemAudio: await describeAudioFile(snapshot.systemAudioPath),
			microphone: await describeAudioFile(snapshot.microphonePath),
		},
	};
	const log: RecordingDiagnosticsLog = existing ?? {
		version: 1,
		createdAt: now,
		updatedAt: now,
		videoPath,
		diagnosticsPath,
		events: [],
	};
	log.updatedAt = now;
	log.videoPath = videoPath;
	log.diagnosticsPath = diagnosticsPath;
	log.events.push(event);
	log.latest = event;

	await fs.writeFile(diagnosticsPath, JSON.stringify(log, null, 2), "utf8");
	return diagnosticsPath;
}
