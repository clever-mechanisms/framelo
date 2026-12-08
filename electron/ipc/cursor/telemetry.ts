import fs from "node:fs/promises";
import { clamp, isFiniteNumber } from "../../../src/lib/valueNormalization";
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
import {
	getScreen,
	getTelemetryPathForVideo,
	parseJsonWithByteOrderMark,
} from "../../ipcCore/utils";
import { getSourceArea } from "../sourceArea";
import { cursorCaptureSession } from "./captureSession";
import {
	type DirtyRectEnvelope,
	normalizeDirtyRectEnvelopes,
	readActivityDirtyRects,
} from "./dirtyRects";
import {
	persistPendingKeystrokes,
	snapshotKeystrokesForPersistence,
	trimKeystrokesAfter,
} from "./keystrokes";
import {
	type CaptureEvents,
	type CapturePoint,
	fields,
	isCursorVisualType,
	normalizeSemanticTarget,
	optionalCaptureEvents,
} from "./semanticTelemetry";

/** The sample list: either the value itself or its `samples` field. */
function readRawCursorSamples(rawSamples: unknown): unknown[] {
	if (Array.isArray(rawSamples)) return rawSamples;
	const nested = (rawSamples as { samples?: unknown } | null | undefined)?.samples;
	return Array.isArray(nested) ? nested : [];
}

export function normalizeCursorTelemetrySamples(rawSamples: unknown): CapturePoint[] {
	const samples = readRawCursorSamples(rawSamples);
	const boundedSamples = samples.slice(0, MAX_CURSOR_SAMPLES);

	return boundedSamples
		.filter((sample: unknown) => Boolean(sample && typeof sample === "object"))
		.map((sample: unknown) => normalizeCursorTelemetryPoint(sample as Partial<CapturePoint>))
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

function normalizeCursorTelemetryPoint(point: Partial<CapturePoint>): CapturePoint {
	const semanticTarget = normalizeSemanticTarget(point.semanticTarget);
	return {
		...(typeof point.inBounds === "boolean" && { inBounds: point.inBounds }),
		...(semanticTarget && { semanticTarget }),
		timeMs: isFiniteNumber(point.timeMs) ? Math.max(0, point.timeMs) : 0,
		cx: isFiniteNumber(point.cx) ? clamp(point.cx, 0, 1) : 0.5,
		cy: isFiniteNumber(point.cy) ? clamp(point.cy, 0, 1) : 0.5,
		interactionType: CURSOR_INTERACTION_TYPES.has(point.interactionType)
			? point.interactionType
			: undefined,
		cursorType: isCursorVisualType(point.cursorType) ? point.cursorType : undefined,
	};
}

type TelemetryResponse = {
	success: true;
	samples: CursorTelemetryPoint[];
} & Partial<CaptureEvents> & {
		dirtyRects?: DirtyRectEnvelope[];
	};

async function readCursorSidecar(videoPath: string): Promise<unknown> {
	try {
		const content = await fs.readFile(getTelemetryPathForVideo(videoPath), "utf-8");
		return parseJsonWithByteOrderMark<unknown>(content);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw error;
	}
}

export async function loadCursorTelemetry(videoPath: string): Promise<TelemetryResponse> {
	const parsed = await readCursorSidecar(videoPath);
	const inline = normalizeDirtyRectEnvelopes(fields(parsed).dirtyRects);
	const dirtyRects = inline.length ? inline : await readActivityDirtyRects(videoPath);
	return {
		success: true,
		samples: normalizeCursorTelemetrySamples(parsed),
		...optionalCaptureEvents(parsed),
		...(dirtyRects.length > 0 && { dirtyRects }),
	};
}

export async function replaceCursorTelemetrySamples(videoPath: string, samples: unknown) {
	let previous: unknown;
	try {
		previous = await readCursorSidecar(videoPath);
	} catch (error) {
		// A replacement can also repair an unreadable JSON payload.
		if (!(error instanceof SyntaxError)) throw error;
	}
	return writeCursorTelemetry(videoPath, { ...fields(previous), samples });
}

export async function writeCursorTelemetry(videoPath: string, samples: unknown) {
	const telemetryPath = getTelemetryPathForVideo(videoPath);
	const normalizedSamples = normalizeCursorTelemetrySamples(samples);

	const dirtyRects = normalizeDirtyRectEnvelopes(fields(samples).dirtyRects);
	const events = {
		...optionalCaptureEvents(samples),
		...(dirtyRects.length > 0 && { dirtyRects }),
	};
	if (normalizedSamples.length === 0 && Object.keys(events).length === 0) {
		await fs.rm(telemetryPath, { force: true });
	} else {
		await fs.writeFile(
			telemetryPath,
			JSON.stringify(
				{ version: CURSOR_TELEMETRY_VERSION, samples: normalizedSamples, ...events },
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

function normalizeToBounds(point: Electron.Point, bounds: Electron.Rectangle) {
	const rawX = (point.x - bounds.x) / Math.max(1, bounds.width);
	const rawY = (point.y - bounds.y) / Math.max(1, bounds.height);
	return {
		cx: clamp(rawX, 0, 1),
		cy: clamp(rawY, 0, 1),
		inBounds: rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1,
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
	return (
		display ??
		getScreen().getDisplayNearestPoint({ x: Math.round(cursor.x), y: Math.round(cursor.y) })
	);
}

/** The rectangle cursor positions are normalized to: the recorded window or area, else display. */
export function getCaptureReferenceBounds(cursor: Electron.Point): Electron.Rectangle {
	const source = ipcState.selectedSource;
	// Areas are fixed rectangles, so they normalize like a window that never moves.
	const fixedBounds = source?.id?.startsWith("window:")
		? cursorCaptureSession.windowBounds
		: getSourceArea(source);
	return fixedBounds ?? getSourceDisplay(source, cursor).bounds;
}

export function normalizeScreenPointToCaptureBounds(
	point: Electron.Point,
	bounds = getCaptureReferenceBounds(point),
) {
	return normalizeToBounds(point, bounds);
}

export function getNormalizedCursorPoint() {
	const cursor = getScreen().getCursorScreenPoint();
	return normalizeScreenPointToCaptureBounds(cursor);
}

export function pushCursorSample(
	cx: number,
	cy: number,
	timeMs: number,
	interactionType: CursorInteractionType = "move",
	cursorType?: CursorVisualType,
	inBounds?: boolean,
) {
	const sample: CapturePoint = {
		timeMs: Math.max(0, timeMs),
		cx,
		cy,
		interactionType,
		cursorType: cursorType ?? ipcState.currentCursorVisualType,
		...(inBounds !== undefined && { inBounds }),
	};
	cursorCaptureSession.push(sample);
	return sample;
}

export function sampleCursorPoint() {
	const point = getNormalizedCursorPoint();
	pushCursorSample(
		point.cx,
		point.cy,
		cursorCaptureSession.elapsedMs(),
		"move",
		undefined,
		point.inBounds,
	);
}

export async function persistPendingCursorTelemetry(videoPath: string) {
	const samples = cursorCaptureSession.pendingSamples;
	const { scrollEvents, appSwitches } = cursorCaptureSession.pendingEvents;
	// Keystrokes (opt-in) are saved next to the cursor telemetry; their failure must not block it.
	try {
		await persistPendingKeystrokes(videoPath);
	} catch (error) {
		console.warn("[CursorTelemetry] Failed to persist keystrokes:", error);
	}

	if (samples.length || scrollEvents.length || appSwitches.length) {
		await writeCursorTelemetry(videoPath, { samples, scrollEvents, appSwitches });
	}
	// A later snapshot may already belong to the next video.
	if (samples === cursorCaptureSession.pendingSamples) cursorCaptureSession.clearPendingSamples();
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
