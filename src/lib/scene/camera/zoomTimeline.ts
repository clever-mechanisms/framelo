// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/zoom_spring.rs
// and crates/rendering/src/zoom.rs (from_amount_center, snap_to_edges, calculate_follow_center).
//
// Deterministic, precomputed zoom camera. Three channels (viewport width, framing
// center and a 0/1 "zoom active" activity) are integrated by analytic springs
// chasing step-function targets every 8 ms. A frame is a pure function of its
// timeline time: the preview (playing or scrubbing), both exporters and the
// native sampler read the same samples, so their frames match by construction.

import { type ClipRegion, mapTimelineTimeToSourceTime } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { CropRegion } from "@/lib/scene/model/framing";
import {
	MAX_ZOOM_SCALE,
	resolveZoomScale,
	type ZoomFocus,
	type ZoomRegion,
} from "@/lib/scene/model/zoom";
import { interpolateCursorPosition } from "../model/cursorPosition";
import { SpringMassDamper, type SpringMassDamperConfig } from "./springMassDamper";
import { partitionPoint } from "./zoomCursorClusters";
import { prepareGimbalTelemetry, ZoomGimbal } from "./zoomGimbal";
import { sampleZoomGlide } from "./zoomGlideArc";
import { opticalAmount, opticalSpring, panSpring } from "./zoomOptical";
import { CHAINED_ZOOM_PAN_GAP_MS } from "./zoomRegionUtils";

export {
	CAP_SCREEN_MOVEMENT_SPRING,
	DEFAULT_CAMERA_SPRING_MULTIPLIERS,
	getZoomSpringTimeScale,
	resolveZoomTimelineSpring,
} from "./zoomOptical";

/**
 * Which zoom camera a project uses. "timeline" is the precomputed spring camera;
 * "legacy" is the eased spring follower that projects saved before it used.
 */
export type ZoomEngine = "timeline" | "legacy";
/** New projects use the timeline camera. */
export const DEFAULT_ZOOM_ENGINE: ZoomEngine = "timeline";

/** Projects saved without the field predate the timeline camera and keep the legacy one. */
export function normalizeZoomEngine(value: unknown): ZoomEngine {
	return value === "timeline" ? "timeline" : "legacy";
}

/** Fixed precompute step (125 Hz). */
export const ZOOM_TIMELINE_STEP_MS = 8;
/**
 * While the amount sits at (or within a hair of) identity the whole frame is
 * visible whatever the center, so the center jumps to its target: an incoming
 * zoom launches already aimed at its focus.
 */
const CENTER_PREAIM_MAX_AMOUNT = 1.03;
/** Hard stop for precompute after the last zoom, should the springs never come to rest. */
const SETTLE_SAFETY_TAIL_MS = 10_000;
/** Floats stored per precomputed step: viewport width, center x, center y, activity. */
const SAMPLE_STRIDE = 4;

export interface ZoomTimelineSample {
	/** Zoom amount (>= 1). */
	amount: number;
	/** Framing center in travel space: 0 is flush left/top, 1 flush right/bottom. */
	centerX: number;
	centerY: number;
	/** Smoothed 0..1 "a zoom is active". */
	activity: number;
}

const IDENTITY_SAMPLE: ZoomTimelineSample = { amount: 1, centerX: 0.5, centerY: 0.5, activity: 0 };

/** Everything the timeline depends on; renderer configs pass straight through. */
export interface ZoomTimelineSettings {
	zoomEngine?: ZoomEngine;
	zoomRegions: ZoomRegion[];
	cursorTelemetry?: CursorTelemetryPoint[];
	/** Maps timeline time to cursor (source) time. Identity when absent or empty. */
	clipRegions?: ClipRegion[];
	cropRegion?: CropRegion;
	connectZooms?: boolean;
	/** Classic mode keeps every zoom on its own spot (no cursor follow). */
	zoomClassicMode?: boolean;
	zoomInDurationMs?: number;
	zoomOutDurationMs?: number;
	cameraSpringStiffnessMultiplier?: number;
	cameraSpringDampingMultiplier?: number;
	cameraSpringMassMultiplier?: number;
}

/** `value` clamped to [0, 1]; a non-finite value (NaN or ±Infinity) becomes the centre, 0.5. */
export function clampUnitOrCenter(value: number) {
	return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}

/** Remaps a scalar so the outer `ratio` band sticks to the edges: [r, 1-r] -> [0, 1]. */
export function snapToEdges(scalar: number, ratio: number) {
	if (ratio <= 0) return scalar;
	const lo = ratio;
	const hi = 1 - ratio + 0.0001;
	if (hi <= lo) return 0.5;
	return Math.min(1, Math.max(0, (scalar - lo) / (hi - lo)));
}

/**
 * A Framelo focus (the content point placed at the stage center, in cropped content UV)
 * to the travel-space center that frames the same viewport.
 */
export function focusToTravelCenter(focus: number, amount: number) {
	if (Number.isNaN(amount) || amount <= 1) return 0.5;
	const halfSpan = 1 / (2 * amount);
	return clampUnitOrCenter((clampUnitOrCenter(focus) - halfSpan) / (1 - 2 * halfSpan));
}

/** The content point at the stage center for a travel-space center (inverse of the above). */
export function travelCenterToFocus(center: number, amount: number) {
	const safeAmount = Math.max(1, amount);
	return center * (1 - 1 / safeAmount) + 1 / (2 * safeAmount);
}

function getSoftEdgeMargin(amount: number) {
	return Math.min(0.12, 0.4 / Math.max(1, amount));
}

export function focusToSoftTravelCenter(focus: number, amount: number) {
	// Limit extra edge bias to a fraction of the viewport, including at maximum zoom.
	const center = focusToTravelCenter(focus, amount);
	const margin = getSoftEdgeMargin(amount);
	return Math.max(0, Math.min(1, (center - margin) / (1 - 2 * margin)));
}

interface PreparedRegion {
	startMs: number;
	endMs: number;
	amount: number;
	focus: ZoomFocus;
	gimbal: ZoomGimbal | null;
}

function prepareRegions(regions: ZoomRegion[], followCursor: boolean): PreparedRegion[] {
	return regions
		.filter(
			(region) =>
				Number.isFinite(region.startMs) &&
				Number.isFinite(region.endMs) &&
				region.endMs > region.startMs,
		)
		.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
		.map((region) => {
			const focus = {
				cx: clampUnitOrCenter(region.focus?.cx ?? 0.5),
				cy: clampUnitOrCenter(region.focus?.cy ?? 0.5),
			};
			const approachEnd =
				region.startMs + Math.min(450, (region.endMs - region.startMs) * 0.35);
			return {
				startMs: region.startMs,
				endMs: region.endMs,
				focus,
				amount: resolveZoomScale(region),
				gimbal:
					followCursor && region.mode !== "manual"
						? new ZoomGimbal(focus, approachEnd)
						: null,
			};
		});
}

interface GlideWindow {
	startMs: number;
	endMs: number;
	from: PreparedRegion;
	to: PreparedRegion;
}

const MIN_CHAINED_ZOOM_GLIDE_GAP_MS = 200;

function glideWindows(regions: PreparedRegion[]) {
	const windows: GlideWindow[] = [];
	for (let i = 1; i < regions.length; i++) {
		const from = regions[i - 1];
		const to = regions[i];
		const gap = to.startMs - from.endMs;
		if (gap >= MIN_CHAINED_ZOOM_GLIDE_GAP_MS && gap <= CHAINED_ZOOM_PAN_GAP_MS)
			windows.push({ from, to, startMs: from.endMs, endMs: to.startMs });
	}
	return windows;
}

interface StepTargets {
	amount: number;
	centerX: number;
	centerY: number;
	activity: number;
	speed: number;
	onset?: boolean;
	glide?: boolean;
	releaseStepMs?: number;
}

function framingTarget(focus: ZoomFocus, amount: number, following: boolean) {
	const center = following ? focusToSoftTravelCenter : focusToTravelCenter;
	return {
		amount,
		centerX: center(focus.cx, amount),
		centerY: center(focus.cy, amount),
		activity: 1,
		speed: 0,
	};
}

export class ZoomTimeline {
	private readonly regions: PreparedRegion[];
	/** Running maximum of region ends, parallel to `regions` (sorted by start). */
	private readonly maxEnds: number[];
	private readonly glides: GlideWindow[];
	private readonly clipRegions: ClipRegion[] | null;
	private readonly springIn: SpringMassDamperConfig;
	private readonly springOut: SpringMassDamperConfig;
	private readonly lastEventMs: number;
	private readonly maxSamples: number;
	private samples = new Float32Array(SAMPLE_STRIDE * 256);
	private sampleCount = 0;
	private centerSim: SpringMassDamper | null = null;
	private auxSim: SpringMassDamper | null = null;
	private readonly telemetry: ReturnType<typeof prepareGimbalTelemetry>;
	private lastRegion: PreparedRegion | null = null;
	private glideStart: {
		window: GlideWindow;
		amount: number;
		exit: ZoomFocus;
		centerX: number;
		centerY: number;
	} | null = null;
	private heldCenter = { x: 0.5, y: 0.5 };

	constructor(settings: ZoomTimelineSettings) {
		this.clipRegions =
			settings.clipRegions && settings.clipRegions.length > 0 ? settings.clipRegions : null;
		this.springIn = opticalSpring(settings, settings.zoomInDurationMs);
		this.springOut = opticalSpring(settings, settings.zoomOutDurationMs);

		this.telemetry = settings.zoomClassicMode
			? []
			: prepareGimbalTelemetry(settings.cursorTelemetry ?? [], settings.cropRegion);
		this.regions = prepareRegions(settings.zoomRegions, this.telemetry.length > 0);

		let runningMax = Number.NEGATIVE_INFINITY;
		this.maxEnds = this.regions.map((region) => {
			runningMax = Math.max(runningMax, region.endMs);
			return runningMax;
		});

		this.glides = settings.connectZooms ? glideWindows(this.regions) : [];

		this.lastEventMs = this.maxEnds.at(-1) ?? 0;
		this.maxSamples =
			Math.ceil((this.lastEventMs + SETTLE_SAFETY_TAIL_MS) / ZOOM_TIMELINE_STEP_MS) + 2;
		this.seed();
	}

	private toCursorTimeMs(timelineMs: number) {
		return this.clipRegions
			? mapTimelineTimeToSourceTime(timelineMs, this.clipRegions)
			: timelineMs;
	}

	/** Same active predicate as Cap: start < t <= end, earliest-starting region wins. */
	private activeRegionAt(timeMs: number): PreparedRegion | null {
		const started = partitionPoint(this.regions, (region) => timeMs > region.startMs);
		const firstReaching = partitionPoint(this.maxEnds, (maxEnd) => maxEnd < timeMs);
		return firstReaching < started ? this.regions[firstReaching] : null;
	}

	private glideAt(timeMs: number): GlideWindow | null {
		const index = partitionPoint(this.glides, (glide) => glide.startMs < timeMs) - 1;
		const glide = index >= 0 ? this.glides[index] : null;
		return glide && timeMs <= glide.endMs ? glide : null;
	}

	private regionTarget(region: PreparedRegion, timeMs: number): StepTargets {
		const onset = this.lastRegion !== region;
		this.lastRegion = region;
		this.glideStart = null;
		let focus = region.focus;
		if (region.gimbal) {
			const cursor = interpolateCursorPosition(
				this.telemetry,
				this.toCursorTimeMs(timeMs),
				250,
			);
			if (cursor) focus = region.gimbal.track(cursor, timeMs, region.amount);
		}
		const target = framingTarget(focus, region.amount, Boolean(region.gimbal));
		this.heldCenter = { x: target.centerX, y: target.centerY };
		return { ...target, onset, speed: region.gimbal?.speed ?? 0 };
	}

	private gapTarget(window: GlideWindow, timeMs: number): StepTargets {
		const gap = window.endMs - window.startMs;
		const exit = window.from.gimbal?.focus ?? window.from.focus;
		if (this.glideStart?.window !== window) {
			const amount = this.auxSim ? opticalAmount(this.auxSim.position.x) : window.from.amount;
			this.glideStart = {
				window,
				amount,
				exit,
				centerX: this.centerSim?.position.x ?? this.heldCenter.x,
				centerY: this.centerSim?.position.y ?? this.heldCenter.y,
			};
		}
		const u = (timeMs - window.startMs) / gap;
		const arc = sampleZoomGlide(
			this.glideStart.exit,
			window.to.focus,
			this.glideStart.amount,
			window.to.amount,
			gap,
			u,
		);
		if (!arc) {
			// A distant cut must finish its release in the available gap, even with Smooth timing.
			// Advance the release clock faster as the cut approaches, retaining the outgoing focus.
			const remaining = Math.max(ZOOM_TIMELINE_STEP_MS, window.endMs - timeMs);
			return {
				...this.idleTarget(),
				releaseStepMs: (ZOOM_TIMELINE_STEP_MS * gap) / remaining,
			};
		}
		const end = framingTarget(window.to.focus, window.to.amount, Boolean(window.to.gimbal));
		const { centerX, centerY } = this.glideStart;
		return {
			...end,
			amount: arc.amount,
			centerX: centerX + (end.centerX - centerX) * arc.progress,
			centerY: centerY + (end.centerY - centerY) * arc.progress,
			glide: true,
		};
	}

	private targetsAt(timeMs: number): StepTargets {
		const region = this.activeRegionAt(timeMs);
		if (region) return this.regionTarget(region, timeMs);
		this.lastRegion = null;
		const glide = this.glideAt(timeMs);
		return glide ? this.gapTarget(glide, timeMs) : this.idleTarget();
	}

	private idleTarget(): StepTargets {
		return {
			amount: 1,
			centerX: this.heldCenter.x,
			centerY: this.heldCenter.y,
			activity: 0,
			speed: 0,
		};
	}

	private pushSample(amount: number, centerX: number, centerY: number, activity: number) {
		if ((this.sampleCount + 1) * SAMPLE_STRIDE > this.samples.length) {
			const grown = new Float32Array(this.samples.length * 2);
			grown.set(this.samples);
			this.samples = grown;
		}
		const offset = this.sampleCount * SAMPLE_STRIDE;
		this.samples[offset] = 1 / amount;
		this.samples[offset + 1] = clampUnitOrCenter(centerX);
		this.samples[offset + 2] = clampUnitOrCenter(centerY);
		this.samples[offset + 3] = Math.min(1, Math.max(0, activity));
		this.sampleCount += 1;
	}

	private seed() {
		const initial = this.targetsAt(0);
		this.heldCenter = { x: initial.centerX, y: initial.centerY };
		this.pushSample(
			Math.max(1, initial.amount),
			initial.centerX,
			initial.centerY,
			initial.activity,
		);
		if (this.regions.length === 0) return;
		this.centerSim = new SpringMassDamper(this.springIn);
		this.centerSim.position = { x: initial.centerX, y: initial.centerY };
		this.centerSim.target = { ...this.centerSim.position };
		this.auxSim = new SpringMassDamper(this.springIn);
		this.auxSim.position = { x: 1 / initial.amount, y: initial.activity };
		this.auxSim.target = { ...this.auxSim.position };
	}

	private advanceOneStep() {
		const centerSim = this.centerSim;
		const auxSim = this.auxSim;
		if (!centerSim || !auxSim) return;
		const stepMs = this.sampleCount * ZOOM_TIMELINE_STEP_MS;
		const targets = this.targetsAt(stepMs);
		centerSim.setConfig(panSpring(targets.speed));
		auxSim.setConfig(targets.activity > 0 ? this.springIn : this.springOut);
		centerSim.target = { x: targets.centerX, y: targets.centerY };
		auxSim.target = { x: 1 / targets.amount, y: targets.activity };

		if (targets.onset && opticalAmount(auxSim.position.x) <= CENTER_PREAIM_MAX_AMOUNT) {
			centerSim.position = { x: targets.centerX, y: targets.centerY };
			centerSim.velocity = { x: 0, y: 0 };
		}
		centerSim.run(ZOOM_TIMELINE_STEP_MS);
		auxSim.run(targets.releaseStepMs ?? ZOOM_TIMELINE_STEP_MS);

		// A glide already supplies an eased optical trajectory. Applying the scale spring
		// a second time would delay the pull-back and miss the incoming scale.
		if (targets.glide) {
			centerSim.position = { ...centerSim.target };
			centerSim.velocity = { x: 0, y: 0 };
			auxSim.position.x = auxSim.target.x;
			auxSim.velocity.x = 0;
		}
		const amount = opticalAmount(auxSim.position.x);
		if (auxSim.position.x > 1 || auxSim.position.x < 1 / MAX_ZOOM_SCALE) {
			auxSim.position.x = 1 / amount;
			auxSim.velocity.x = 0;
		}

		this.pushSample(amount, centerSim.position.x, centerSim.position.y, auxSim.position.y);

		// Past the last zoom and at rest, every later step repeats this sample.
		if (
			this.sampleCount >= this.maxSamples ||
			(stepMs > this.lastEventMs && centerSim.isAtRest() && auxSim.isAtRest())
		) {
			this.centerSim = null;
			this.auxSim = null;
		}
	}

	/** Precomputes the steps needed to sample `timeMs`. Cheap and amortized. */
	ensurePrecomputedUntil(timeMs: number) {
		const safeMs = Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0;
		const needed = Math.ceil(safeMs / ZOOM_TIMELINE_STEP_MS) + 2;
		while (this.sampleCount < needed && this.centerSim) {
			this.advanceOneStep();
		}
	}

	/** Number of precomputed steps (for tests and diagnostics). */
	get precomputedSteps() {
		return this.sampleCount;
	}

	/** The camera at a timeline time: index + lerp over the precomputed steps. */
	sample(timeMs: number): ZoomTimelineSample {
		this.ensurePrecomputedUntil(timeMs);
		if (this.sampleCount === 0) return { ...IDENTITY_SAMPLE };
		const last = this.sampleCount - 1;
		const position =
			(Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0) / ZOOM_TIMELINE_STEP_MS;
		const index = Math.min(Math.floor(position), last);
		const next = Math.min(index + 1, last);
		const fraction = Math.min(1, Math.max(0, position - index));
		const a = index * SAMPLE_STRIDE;
		const b = next * SAMPLE_STRIDE;
		const lerp = (offset: number) =>
			this.samples[a + offset] +
			(this.samples[b + offset] - this.samples[a + offset]) * fraction;
		return {
			amount: opticalAmount(lerp(0)),
			centerX: lerp(1),
			centerY: lerp(2),
			activity: Math.min(1, Math.max(0, lerp(3))),
		};
	}
}
