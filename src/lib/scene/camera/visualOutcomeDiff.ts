import type { ZoomFocus } from "@/lib/scene/model/zoom";
import type {
	AutonomousVisualEvent,
	DirtyRectEnvelope,
	NormalizedRect,
	VideoFrameSampler,
	VisualOutcomeAnalysis,
} from "./smartZoomTypes";
import {
	CELL_COUNT,
	downsampleFrameToRgbGrid,
	edgeDistance,
	gridComponents,
	gridDelta,
	rectCenter,
	winningComponent,
} from "./visualOutcomeComponents";

export {
	DIFF_GRID_COLS,
	DIFF_GRID_ROWS,
	downsampleFrameToRgbGrid,
} from "./visualOutcomeComponents";
export const DIFF_FRAME_WIDTH = 160,
	DIFF_FRAME_HEIGHT = 90;
export const MAX_VISUAL_OUTCOME_FRAMES = 96,
	MAX_ANALYZED_ACTIONS = 24;
export const PRE_ACTION_OFFSET_MS = 120,
	POST_ACTION_OFFSETS_MS = [160, 420, 740, 1120, 1580] as const;
export const FRAME_DELTA_THRESHOLD = 0.042,
	BASELINE_DELTA_THRESHOLD = 0.048;
export const FULL_SCREEN_COVERAGE_THRESHOLD = 0.34,
	SUSTAINED_MOTION_COVERAGE_THRESHOLD = 0.14,
	SUSTAINED_MOTION_RATIO_THRESHOLD = 0.72;
export const REMOTE_RESULT_DISTANCE_THRESHOLD = 0.26;
export const AUTONOMOUS_GAP_MIN_MS = 2600,
	AUTONOMOUS_SCAN_STEP_MS = 1200,
	AUTONOMOUS_STABILITY_OFFSETS_MS = [550, 1150] as const,
	AUTONOMOUS_STABILITY_MAX_DELTA = 0.02,
	MAX_AUTONOMOUS_FRAMES = 24;

export interface VisualAction {
	timeMs: number;
	focus: ZoomFocus;
}
interface TimeRange {
	startMs: number;
	endMs: number;
}
const unlimitedTime = { startMs: 0, endMs: Infinity };

/** Counts attempts, including failed seeks. One instance belongs to the entire recording. */
export class FrameBudget {
	private frames = 0;
	private scans = 0;
	private actions = 0;
	get remaining() {
		return MAX_VISUAL_OUTCOME_FRAMES - this.frames;
	}
	get canScan() {
		return this.remaining > 0 && this.scans < MAX_AUTONOMOUS_FRAMES;
	}
	beginAction() {
		if (!this.remaining || this.actions >= MAX_ANALYZED_ACTIONS) return false;
		this.actions++;
		return true;
	}
	async sample(sampler: VideoFrameSampler, timeMs: number, scan = false) {
		if (!this.remaining || (scan && !this.canScan)) return null;
		this.frames++;
		if (scan) this.scans++;
		try {
			const frame = await sampler.sampleFrame(timeMs);
			if (
				!frame ||
				frame.width < 1 ||
				frame.height < 1 ||
				frame.data.length < 4 * frame.width * frame.height
			)
				return null;
			return downsampleFrameToRgbGrid(frame);
		} catch {
			return null;
		}
	}
}
interface Change {
	coverage: number;
	bounds: NormalizedRect | null;
	timeMs: number | null;
}
const emptyChange: Change = { coverage: 0, bounds: null, timeMs: null };
function classify(
	change: Change,
	point: ZoomFocus,
	source: VisualOutcomeAnalysis["source"],
	sustained = false,
	full = false,
): VisualOutcomeAnalysis {
	const { coverage, bounds, timeMs } = change;
	const transition =
		full ||
		coverage >= FULL_SCREEN_COVERAGE_THRESHOLD ||
		(sustained && coverage >= SUSTAINED_MOTION_COVERAGE_THRESHOLD);
	const kind = transition ? "fullScreenTransition" : localKind(bounds, point);
	return {
		kind,
		bounds,
		focus: bounds && rectCenter(bounds),
		totalCoverage: coverage,
		isSustainedMotion: sustained,
		confidence: kind === "none" ? 0 : Math.min(1, 0.6 + coverage),
		peakTimeMs: coverage > 0 || full ? timeMs : null,
		source,
	};
}
function localKind(bounds: NormalizedRect | null, point: ZoomFocus) {
	if (!bounds) return "none";
	return edgeDistance(point, bounds) < REMOTE_RESULT_DISTANCE_THRESHOLD
		? "localNearClick"
		: "localRemoteResult";
}
function changedArea(baseline: Float32Array, frame: Float32Array, action: VisualAction): Change {
	const delta = gridDelta(baseline, frame, BASELINE_DELTA_THRESHOLD);
	return {
		coverage: delta.coverage,
		bounds: winningComponent(gridComponents(delta.weights), action.focus),
		timeMs: action.timeMs,
	};
}
function peakChange(peak: Change, next: Change) {
	// Keep the strongest surviving component even when a noisier frame has none.
	const higher = next.coverage > peak.coverage;
	const best = (higher && next.bounds) || !peak.bounds ? next : peak;
	return { ...best, coverage: Math.max(next.coverage, peak.coverage) };
}

export async function analyzeActionVisualOutcome(
	action: VisualAction,
	sampler: VideoFrameSampler,
	budget = new FrameBudget(),
	range = unlimitedTime,
) {
	const noEvidence = () => classify(emptyChange, action.focus, "none");
	if (!budget.beginAction()) return noEvidence();
	const baseline = await budget.sample(
		sampler,
		Math.max(range.startMs, action.timeMs - PRE_ACTION_OFFSET_MS),
	);
	if (!baseline) return noEvidence();
	let previous = baseline,
		peak = emptyChange,
		quiet = 0,
		samples = 0,
		moving = 0;
	for (const offset of POST_ACTION_OFFSETS_MS) {
		const timeMs = action.timeMs + offset;
		if (!budget.remaining || timeMs > range.endMs || quiet >= 2) break;
		const frame = await budget.sample(sampler, timeMs);
		if (!frame) continue;
		const motion = gridDelta(previous, frame, FRAME_DELTA_THRESHOLD).coverage >= 3 / CELL_COUNT;
		samples++;
		moving += Number(motion);
		quiet = motion ? 0 : quiet + 1;
		peak = peakChange(peak, changedArea(baseline, frame, { ...action, timeMs }));
		previous = frame;
	}
	if (!samples) return noEvidence();
	return classify(
		peak,
		action.focus,
		"frameDiff",
		samples >= 2 && moving / samples >= SUSTAINED_MOTION_RATIO_THRESHOLD,
	);
}
export async function analyzeVisualOutcomes(
	actions: readonly VisualAction[],
	sampler: VideoFrameSampler,
	budget = new FrameBudget(),
	range = unlimitedTime,
) {
	const outcomes = new Map<number, VisualOutcomeAnalysis>();
	for (const action of actions.slice(0, MAX_ANALYZED_ACTIONS)) {
		if (!budget.remaining) break;
		outcomes.set(
			action.timeMs,
			await analyzeActionVisualOutcome(action, sampler, budget, range),
		);
	}
	return outcomes;
}

export function analyzeDirtyRectOutcome(
	envelopes: readonly DirtyRectEnvelope[],
	actionTimeMs: number,
	actionPoint: ZoomFocus,
) {
	const window = envelopes.filter(
		(e) => e.timeMs >= actionTimeMs && e.timeMs <= actionTimeMs + 900,
	);
	let peak = emptyChange;
	let full = false;
	const movingBins = new Set<number>();
	for (const e of window) {
		const bounds = winningComponent(
			e.rects.map((r) => ({ bounds: r, weight: r.width * r.height })),
			actionPoint,
			3 / CELL_COUNT,
		);
		peak = peakChange(peak, { coverage: e.totalCoverage, bounds, timeMs: e.timeMs });
		if (e.totalCoverage > 0)
			movingBins.add(Math.min(2, Math.floor((e.timeMs - actionTimeMs) / 300)));
		if (e.isFullScreenTransition) full = true;
	}
	return classify(
		peak,
		actionPoint,
		"dirtyRects",
		movingBins.size / 3 >= SUSTAINED_MOTION_RATIO_THRESHOLD,
		full,
	);
}

const middle = { cx: 0.5, cy: 0.5 };
async function stablePopup(
	baseline: Float32Array,
	detected: Float32Array,
	timeMs: number,
	sampler: VideoFrameSampler,
	budget: FrameBudget,
) {
	const change = changedArea(baseline, detected, { timeMs, focus: middle });
	if (
		!change.bounds ||
		change.coverage < 0.015 ||
		change.coverage >= FULL_SCREEN_COVERAGE_THRESHOLD
	)
		return null;
	for (const offset of AUTONOMOUS_STABILITY_OFFSETS_MS) {
		const confirm = await budget.sample(sampler, timeMs + offset, true);
		if (
			!confirm ||
			gridDelta(detected, confirm, FRAME_DELTA_THRESHOLD).coverage >=
				AUTONOMOUS_STABILITY_MAX_DELTA
		)
			return null;
		const still = changedArea(baseline, confirm, { timeMs, focus: middle });
		if (
			!still.bounds ||
			still.coverage < 0.015 ||
			edgeDistance(rectCenter(change.bounds), still.bounds) > 0.06
		)
			return null;
	}
	return {
		timeMs,
		stableEndMs: timeMs + AUTONOMOUS_STABILITY_OFFSETS_MS[1],
		bounds: change.bounds,
		focus: rectCenter(change.bounds),
		coverage: change.coverage,
	};
}
const LAST_STABILITY_OFFSET_MS = AUTONOMOUS_STABILITY_OFFSETS_MS[1];
async function scanGap(range: TimeRange, sampler: VideoFrameSampler, budget: FrameBudget) {
	const events: AutonomousVisualEvent[] = [];
	const baseline = await budget.sample(sampler, range.startMs, true);
	if (!baseline) return events;
	let lastPopup: Float32Array | null = null;
	for (
		let t = range.startMs + AUTONOMOUS_SCAN_STEP_MS;
		t + LAST_STABILITY_OFFSET_MS < range.endMs && budget.canScan;
		t += AUTONOMOUS_SCAN_STEP_MS
	) {
		const frame = await budget.sample(sampler, t, true);
		if (!frame) continue;
		if (
			lastPopup &&
			gridDelta(lastPopup, frame, FRAME_DELTA_THRESHOLD).coverage <
				AUTONOMOUS_STABILITY_MAX_DELTA
		)
			continue;
		if (gridDelta(baseline, frame, BASELINE_DELTA_THRESHOLD).coverage < 0.015) {
			lastPopup = null;
			continue;
		}
		const event = await stablePopup(baseline, frame, t, sampler, budget);
		if (event) {
			events.push(event);
			lastPopup = frame;
		}
	}
	return events;
}
export async function detectAutonomousVisualEvents(
	actions: readonly VisualAction[],
	outcomes: ReadonlyMap<number, VisualOutcomeAnalysis>,
	sampler: VideoFrameSampler,
	totalMs: number,
	budget = new FrameBudget(),
	startMs = 0,
) {
	const events: AutonomousVisualEvent[] = [];
	const times = [startMs, ...actions.map((a) => a.timeMs).sort((a, b) => a - b), totalMs];
	for (let i = 1; i < times.length && budget.canScan; i++) {
		const previous = times[i - 1];
		if (
			times[i] - previous <= AUTONOMOUS_GAP_MIN_MS ||
			outcomes.get(previous)?.isSustainedMotion
		)
			continue;
		const baseline = i === 1 ? previous : previous + POST_ACTION_OFFSETS_MS[0];
		events.push(...(await scanGap({ startMs: baseline, endMs: times[i] }, sampler, budget)));
	}
	return events;
}

function waitForVideo(
	video: HTMLVideoElement,
	event: "seeked" | "loadedmetadata",
	start: () => void,
) {
	return new Promise<boolean>((resolve) => {
		const finish = (ok: boolean) => {
			clearTimeout(timeout);
			video.removeEventListener(event, done);
			video.removeEventListener("error", failed);
			resolve(ok);
		};
		const done = () => finish(true);
		const failed = () => finish(false);
		const timeout = setTimeout(failed, 1500);
		video.addEventListener(event, done);
		video.addEventListener("error", failed);
		try {
			start();
		} catch {
			failed();
		}
	});
}
function seek(video: HTMLVideoElement, time: number) {
	if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - time) < 0.0005)
		return Promise.resolve(true);
	return waitForVideo(video, "seeked", () => {
		video.currentTime = time;
	});
}
function detachedDecoder(source: HTMLVideoElement) {
	const video = source.ownerDocument.createElement("video");
	video.preload = "metadata";
	video.muted = true;
	const ready = waitForVideo(video, "loadedmetadata", () => {
		video.src = source.currentSrc || source.src;
	});
	return { video, ready };
}
/** Serialize seeks on a paused video and restore its playhead. An isolated decoder
 * reads the same source independently, including while the preview is playing. */
export function createHtmlVideoFrameSampler(
	source: HTMLVideoElement,
	width = DIFF_FRAME_WIDTH,
	height = DIFF_FRAME_HEIGHT,
	options: { isolated?: boolean } = {},
): VideoFrameSampler {
	const { video, ready } = options.isolated
		? detachedDecoder(source)
		: { video: source, ready: Promise.resolve(true) };
	const canvas = video.ownerDocument.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	async function sample(timeMs: number) {
		if (!ctx || !(await ready) || !video.paused || !Number.isFinite(video.duration))
			return null;
		const original = video.currentTime;
		try {
			if (!(await seek(video, Math.max(0, Math.min(timeMs / 1000, video.duration)))))
				return null;
			ctx.drawImage(video, 0, 0, width, height);
			return ctx.getImageData(0, 0, width, height);
		} catch {
			return null;
		} finally {
			if (!options.isolated && (video.currentTime !== original || video.seeking))
				await seek(video, original);
		}
	}
	let queue = Promise.resolve();
	return {
		sampleFrame(timeMs) {
			const result = queue.then(() => sample(timeMs));
			queue = result.then(
				() => undefined,
				() => undefined,
			);
			return result;
		},
	};
}
