import type { ExtendedCursorTelemetryPoint } from "@/lib/scene/camera/smartZoomTypes";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { AUTO_ZOOM_PRESETS } from "../autoZoom/autoZoomPresets";
import { timeIndex } from "../autoZoom/clipTelemetryMapping";
import { isExplicitClick } from "../autoZoom/interactionExtraction";

const MIN_DWELL_DURATION_MS = 450;
const MAX_DWELL_DURATION_MS = 2600;
const DWELL_MOVE_THRESHOLD = 0.02;

interface ZoomDwellCandidate {
	centerTimeMs: number;
	strength: number;
}

interface CursorInteractionCandidate {
	kind:
		| "dwell"
		| "click-like"
		| "double-click-like"
		| "text-focus-like"
		| "dropdown-open"
		| "text-selection"
		| "text-field-click";
}

export {
	buildInteractionZoomSuggestions,
	buildSmartAutoZoomSuggestions,
	type InteractionZoomSuggestionResult,
	type SuggestedZoomRegion,
} from "../autoZoom/smartAutoZoomEngine";
export const CLICK_CLUSTER_MERGE_GAP_MS = AUTO_ZOOM_PRESETS.balanced.clusterGapMs;
/** Symmetric padding for callers requesting the legacy timing explicitly. */
export const CLICK_CLUSTER_PAD_MS = 500;

function normalizeTelemetrySample(
	sample: ExtendedCursorTelemetryPoint,
	totalMs: number,
): ExtendedCursorTelemetryPoint {
	return {
		...sample,
		timeMs: Math.max(0, Math.min(sample.timeMs, totalMs)),
		cx: Math.max(0, Math.min(sample.cx, 1)),
		cy: Math.max(0, Math.min(sample.cy, 1)),
	};
}

function applyCursorTypeInRange(
	samples: CursorTelemetryPoint[],
	startMs: number,
	endMs: number,
	cursorType: NonNullable<CursorTelemetryPoint["cursorType"]>,
) {
	for (
		let i = timeIndex(samples, startMs);
		i < samples.length && samples[i].timeMs <= endMs;
		i++
	) {
		const sample = samples[i];
		if (!sample.cursorType) {
			sample.cursorType = cursorType;
		}
	}
}

export function normalizeCursorTelemetry(
	telemetry: ExtendedCursorTelemetryPoint[],
	totalMs: number,
): ExtendedCursorTelemetryPoint[] {
	const normalized = [...telemetry]
		.filter(
			(sample) =>
				Number.isFinite(sample.timeMs) &&
				Number.isFinite(sample.cx) &&
				Number.isFinite(sample.cy),
		)
		.sort((a, b) => a.timeMs - b.timeMs)
		.map((sample) => normalizeTelemetrySample(sample, totalMs));

	const releases = normalized.filter((s) => s.interactionType === "mouseup");
	for (const candidate of detectInteractionCandidates(normalized, releases)) {
		const range = TEXT_CURSOR_RANGE_BY_KIND[candidate.kind];
		if (!range) continue;
		applyCursorTypeInRange(
			normalized,
			candidate.centerTimeMs - range.beforeMs,
			candidate.centerTimeMs + range.afterMs,
			"text",
		);
	}

	for (const sample of normalized) {
		applyDragCursorType(normalized, sample, releases);
	}

	return normalized;
}

/** How long around a text interaction the cursor reads as a text cursor. */
const TEXT_CURSOR_RANGE_BY_KIND: Partial<
	Record<CursorInteractionCandidate["kind"], { beforeMs: number; afterMs: number }>
> = {
	"text-selection": { beforeMs: 140, afterMs: 1200 },
	"text-field-click": { beforeMs: 100, afterMs: 900 },
	"text-focus-like": { beforeMs: 100, afterMs: 900 },
};

/**
 * A click held and moved before its mouseup is a drag: mostly sideways reads as selecting text,
 * otherwise as grabbing.
 */
function applyDragCursorType(
	samples: CursorTelemetryPoint[],
	sample: CursorTelemetryPoint,
	releases: CursorTelemetryPoint[],
) {
	if (sample.interactionType !== "click" && sample.interactionType !== "double-click") {
		return;
	}

	const mouseUp = releases[timeIndex(releases, sample.timeMs, true)];
	if (!mouseUp) {
		return;
	}

	const dragDuration = mouseUp.timeMs - sample.timeMs;
	const dragDistance = Math.hypot(mouseUp.cx - sample.cx, mouseUp.cy - sample.cy);
	if (dragDuration >= 160 && dragDistance > 0.015) {
		const isTextDrag =
			Math.abs(mouseUp.cx - sample.cx) > Math.abs(mouseUp.cy - sample.cy) * 1.8;
		applyCursorTypeInRange(
			samples,
			sample.timeMs,
			mouseUp.timeMs,
			isTextDrag ? "text" : "closed-hand",
		);
	}
}

function detectZoomDwellCandidates(samples: CursorTelemetryPoint[]): ZoomDwellCandidate[] {
	if (samples.length < 2) {
		return [];
	}

	const dwellCandidates: ZoomDwellCandidate[] = [];
	let runStart = 0;

	const pushRunIfDwell = (startIndex: number, endIndexExclusive: number) => {
		if (endIndexExclusive - startIndex < 2) {
			return;
		}

		const start = samples[startIndex];
		const end = samples[endIndexExclusive - 1];
		const runDuration = end.timeMs - start.timeMs;
		if (runDuration < MIN_DWELL_DURATION_MS || runDuration > MAX_DWELL_DURATION_MS) {
			return;
		}

		dwellCandidates.push({
			centerTimeMs: Math.round((start.timeMs + end.timeMs) / 2),
			strength: runDuration,
		});
	};

	for (let index = 1; index < samples.length; index += 1) {
		const prev = samples[index - 1];
		const curr = samples[index];
		const distance = Math.hypot(curr.cx - prev.cx, curr.cy - prev.cy);

		if (distance > DWELL_MOVE_THRESHOLD) {
			pushRunIfDwell(runStart, index);
			runStart = index;
		}
	}
	pushRunIfDwell(runStart, samples.length);

	return dwellCandidates;
}

function detectInteractionCandidates(
	samples: CursorTelemetryPoint[],
	releases: CursorTelemetryPoint[],
) {
	const explicit = samples.filter(isExplicitClick).map((sample) => ({
		centerTimeMs: sample.timeMs,
		kind: classifyPostClickBehavior(samples, sample, releases),
	}));
	const textDwells = detectZoomDwellCandidates(samples)
		.filter((candidate) => candidate.strength >= 1100)
		.map((candidate) => ({
			centerTimeMs: candidate.centerTimeMs,
			kind: "text-focus-like" as const,
		}));
	return [...explicit, ...textDwells];
}

/**
 * Analyzes cursor movement after a click to classify the interaction pattern.
 *
 * - **dropdown-open**: click followed by slow downward cursor movement (browsing items)
 * - **text-selection**: click followed by primarily horizontal drag movement
 * - **text-field-click**: click followed by cursor staying mostly still (dwell)
 * - **double-click-like**: explicit double-click interaction type
 * - **click-like**: generic click with no recognizable post-click pattern
 */
function classifyPostClickBehavior(
	samples: CursorTelemetryPoint[],
	clickSample: CursorTelemetryPoint,
	releases: CursorTelemetryPoint[],
): CursorInteractionCandidate["kind"] {
	// Explicit double-click from native cursor telemetry
	if (clickSample.interactionType === "double-click") {
		return "double-click-like";
	}

	const clickTime = clickSample.timeMs;

	// Check for mouseup shortly after (drag detection)
	const mouseUpAfter = releases[timeIndex(releases, clickTime, true)];

	if (mouseUpAfter && mouseUpAfter.timeMs - clickTime < 3000) {
		const dragDx = Math.abs(mouseUpAfter.cx - clickSample.cx);
		const dragDy = Math.abs(mouseUpAfter.cy - clickSample.cy);
		const dragDuration = mouseUpAfter.timeMs - clickTime;

		// Text selection: horizontal drag > 3% of screen, mostly horizontal, duration 200ms+
		if (dragDuration >= 200 && dragDx > 0.03 && dragDx > dragDy * 1.8) {
			return "text-selection";
		}
	}

	// Analyze trajectory in the 400ms-2000ms window after click
	const moveSamples = samples
		.slice(
			timeIndex(samples, clickTime + 100, true),
			timeIndex(samples, clickTime + 2000, true),
		)
		.filter((s) => s.interactionType === "move" || !s.interactionType);

	if (moveSamples.length < 3) {
		// Very few move samples after click = cursor stayed still = text field click
		return "text-field-click";
	}

	// Compute displacement from click position
	let maxDist = 0;
	let totalAbsDy = 0;
	let totalAbsDx = 0;
	for (const s of moveSamples) {
		const dist = Math.hypot(s.cx - clickSample.cx, s.cy - clickSample.cy);
		maxDist = Math.max(maxDist, dist);
		totalAbsDx += Math.abs(s.cx - clickSample.cx);
		totalAbsDy += Math.abs(s.cy - clickSample.cy);
	}

	// Cursor barely moved after click: text field click (dwell)
	if (maxDist < 0.02) {
		return "text-field-click";
	}

	// Primarily downward movement after click: dropdown open
	const netDy = (moveSamples.at(-1)?.cy ?? clickSample.cy) - clickSample.cy;

	if (netDy > 0.03 && totalAbsDy > totalAbsDx * 1.5) {
		return "dropdown-open";
	}

	// Primarily horizontal movement: text selection (fallback if no mouseup)
	if (totalAbsDx > 0.03 && totalAbsDx > totalAbsDy * 1.8) {
		return "text-selection";
	}

	return "click-like";
}
