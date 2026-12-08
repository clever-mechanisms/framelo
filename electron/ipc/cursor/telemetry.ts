import fs from "node:fs/promises";
import { clamp } from "../../../src/lib/valueNormalization";
import {
	CURSOR_SAMPLE_INTERVAL_MS,
	CURSOR_TELEMETRY_VERSION,
	MAX_CURSOR_SAMPLES,
} from "../../ipcCore/constants";
import { ipcState } from "../../ipcCore/state";
import type {
	CursorInteractionType,
	CursorTelemetryPoint,
	CursorVisualType,
	SelectedSource,
} from "../../ipcCore/types";
import { getScreen, getTelemetryPathForVideo } from "../../ipcCore/utils";
import { getSourceArea } from "../sourceArea";
import { cursorCaptureSession } from "./captureSession";
import {
	persistPendingKeystrokes,
	snapshotKeystrokesForPersistence,
	trimKeystrokesAfter,
} from "./keystrokes";

/** The sample list: either the value itself or its `samples` field. */
function readRawCursorSamples(rawSamples: unknown): unknown[] {
	if (Array.isArray(rawSamples)) return rawSamples;
	const nested = (rawSamples as { samples?: unknown } | null | undefined)?.samples;
	return Array.isArray(nested) ? nested : [];
}

export function normalizeCursorTelemetrySamples(rawSamples: unknown): CursorTelemetryPoint[] {
	const samples = readRawCursorSamples(rawSamples);
	const boundedSamples = samples.slice(0, MAX_CURSOR_SAMPLES);

	return boundedSamples
		.filter((sample: unknown) => Boolean(sample && typeof sample === "object"))
		.map((sample: unknown) =>
			normalizeCursorTelemetryPoint(sample as Partial<CursorTelemetryPoint>),
		)
		.sort((a, b) => a.timeMs - b.timeMs);
}

const CURSOR_INTERACTION_TYPES: ReadonlySet<unknown> = new Set<CursorInteractionType>([
	"click",
	"double-click",
	"right-click",
	"middle-click",
	"move",
	"mouseup",
]);

const CURSOR_VISUAL_TYPES: ReadonlySet<unknown> = new Set<CursorVisualType>([
	"arrow",
	"text",
	"pointer",
	"crosshair",
	"open-hand",
	"closed-hand",
	"resize-ew",
	"resize-ns",
	"not-allowed",
]);

function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function normalizeCursorTelemetryPoint(point: Partial<CursorTelemetryPoint>): CursorTelemetryPoint {
	return {
		timeMs: isFiniteNumber(point.timeMs) ? Math.max(0, point.timeMs) : 0,
		cx: isFiniteNumber(point.cx) ? clamp(point.cx, 0, 1) : 0.5,
		cy: isFiniteNumber(point.cy) ? clamp(point.cy, 0, 1) : 0.5,
		interactionType: CURSOR_INTERACTION_TYPES.has(point.interactionType)
			? point.interactionType
			: undefined,
		cursorType: CURSOR_VISUAL_TYPES.has(point.cursorType) ? point.cursorType : undefined,
	};
}

export async function writeCursorTelemetry(videoPath: string, samples: unknown) {
	const telemetryPath = getTelemetryPathForVideo(videoPath);
	const normalizedSamples = normalizeCursorTelemetrySamples(samples);

	if (normalizedSamples.length === 0) {
		await fs.rm(telemetryPath, { force: true });
	} else {
		await fs.writeFile(
			telemetryPath,
			JSON.stringify(
				{ version: CURSOR_TELEMETRY_VERSION, samples: normalizedSamples },
				null,
				2,
			),
			"utf-8",
		);
	}

	return normalizedSamples;
}

export function pauseCursorCaptureAtBoundary(pausedAtMs: number) {
	if (cursorCaptureSession.paused) {
		return;
	}

	const pausedElapsedMs = cursorCaptureSession.elapsedMs(pausedAtMs);
	cursorCaptureSession.keepSamplesUntil(pausedElapsedMs);
	trimKeystrokesAfter(pausedElapsedMs);
	cursorCaptureSession.pause(pausedAtMs);
}

type Rect = { x: number; y: number; width: number; height: number };

function normalizeToBounds(point: Electron.Point, bounds: Rect) {
	return {
		cx: clamp((point.x - bounds.x) / Math.max(1, bounds.width), 0, 1),
		cy: clamp((point.y - bounds.y) / Math.max(1, bounds.height), 0, 1),
	};
}

/** The recorded display, or the one nearest the cursor when the source names none. */
function getSourceDisplay(source: SelectedSource | null, cursor: Electron.Point) {
	const displayId = Number(source?.display_id);
	const display = Number.isFinite(displayId)
		? getScreen()
				.getAllDisplays()
				.find((candidate) => candidate.id === displayId)
		: undefined;
	return display ?? getScreen().getDisplayNearestPoint(cursor);
}

/** The rectangle cursor positions are normalized to: the recorded window or area, else display. */
function getCursorReferenceBounds(cursor: Electron.Point): Rect {
	const source = ipcState.selectedSource;
	// Areas are fixed rectangles, so they normalize like a window that never moves.
	const fixedBounds = source?.id?.startsWith("window:")
		? cursorCaptureSession.windowBounds
		: getSourceArea(source);
	return fixedBounds ?? getSourceDisplay(source, cursor).bounds;
}

export function getNormalizedCursorPoint() {
	const cursor = getScreen().getCursorScreenPoint();
	return normalizeToBounds(cursor, getCursorReferenceBounds(cursor));
}

export function pushCursorSample(
	cx: number,
	cy: number,
	timeMs: number,
	interactionType: CursorInteractionType = "move",
	cursorType?: CursorVisualType,
) {
	cursorCaptureSession.push({
		timeMs: Math.max(0, timeMs),
		cx,
		cy,
		interactionType,
		cursorType: cursorType ?? ipcState.currentCursorVisualType,
	} as CursorTelemetryPoint);
}

export function sampleCursorPoint() {
	const point = getNormalizedCursorPoint();
	pushCursorSample(point.cx, point.cy, cursorCaptureSession.elapsedMs(), "move");
}

export async function persistPendingCursorTelemetry(videoPath: string) {
	// Keystrokes (opt-in) are saved next to the cursor telemetry; their failure must not block it.
	try {
		await persistPendingKeystrokes(videoPath);
	} catch (error) {
		console.warn("[CursorTelemetry] Failed to persist keystrokes:", error);
	}

	const telemetryPath = getTelemetryPathForVideo(videoPath);
	if (cursorCaptureSession.pendingSamples.length > 0) {
		await fs.writeFile(
			telemetryPath,
			JSON.stringify(
				{ version: CURSOR_TELEMETRY_VERSION, samples: cursorCaptureSession.pendingSamples },
				null,
				2,
			),
			"utf-8",
		);
	}
	cursorCaptureSession.clearPendingSamples();
}

export function snapshotCursorTelemetryForPersistence() {
	snapshotKeystrokesForPersistence();
	cursorCaptureSession.snapshotSamples();
}

export function startCursorSampling() {
	cursorCaptureSession.stopSampling();

	// Use recursive setTimeout with drift compensation instead of setInterval.
	// Under CPU load setInterval bunches or skips callbacks, creating large gaps
	// in telemetry data.  This approach measures wall-clock drift each tick and
	// adjusts the next delay so samples stay close to the target interval.
	let nextExpectedMs = Date.now() + CURSOR_SAMPLE_INTERVAL_MS;

	const tick = () => {
		if (cursorCaptureSession.active && !cursorCaptureSession.paused) {
			sampleCursorPoint();
		}

		const now = Date.now();
		const drift = now - nextExpectedMs;
		nextExpectedMs += CURSOR_SAMPLE_INTERVAL_MS;

		// If we fell behind by more than one full interval, reset the baseline
		// so we don't try to "catch up" with a burst of rapid samples.
		if (drift > CURSOR_SAMPLE_INTERVAL_MS) {
			nextExpectedMs = now + CURSOR_SAMPLE_INTERVAL_MS;
		}

		const delay = Math.max(1, nextExpectedMs - now);
		cursorCaptureSession.scheduleSampling(setTimeout(tick, delay));
	};

	cursorCaptureSession.scheduleSampling(setTimeout(tick, CURSOR_SAMPLE_INTERVAL_MS));
}
