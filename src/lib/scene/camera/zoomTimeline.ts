// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/zoom_spring.rs
// and crates/rendering/src/zoom.rs (from_amount_center, snap_to_edges, calculate_follow_center).
//
// Deterministic, precomputed zoom camera. Three channels (zoom amount, framing
// center and a 0/1 "zoom active" activity) are integrated by analytic springs
// chasing step-function targets every 8 ms. A frame is a pure function of its
// timeline time: the preview (playing or scrubbing), both exporters and the
// native sampler read the same samples, so their frames match by construction.

import { type ClipRegion, mapTimelineTimeToSourceTime } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { CropRegion } from "@/lib/scene/model/framing";
import { ZOOM_DEPTH_SCALES, type ZoomRegion } from "@/lib/scene/model/zoom";
import { SpringMassDamper, type SpringMassDamperConfig } from "./springMassDamper";
import {
	buildCursorClusters,
	type ClickCluster,
	clusterCenterAt,
	createCropMap,
	partitionPoint,
} from "./zoomCursorClusters";
import { CHAINED_ZOOM_PAN_GAP_MS } from "./zoomRegionUtils";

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
const CENTER_PREAIM_MAX_AMOUNT = 1.0005;
/** Cap's per-segment `edge_snap_ratio` default (Framelo's auto snap ratio is the same). */
const EDGE_SNAP_RATIO = 0.25;
/** Cap's `ScreenMovementSpring` default. */
export const CAP_SCREEN_MOVEMENT_SPRING = { stiffness: 200, damping: 40, mass: 2.25 } as const;
/**
 * Framelo's default camera spring multipliers (stiffness, damping, mass). They map onto the
 * Cap spring relative to these values, so a project on the defaults gets Cap's spring exactly.
 */
export const DEFAULT_CAMERA_SPRING_MULTIPLIERS = {
	stiffness: 1,
	damping: 1.13,
	mass: 1.12,
} as const;
/**
 * The zoom in/out durations (Focused 200 ms, Smooth ~1.5 s / ~1 s) stretch the spring in
 * time: the Focused duration keeps Cap's spring, every extra 600 ms (about one settle of
 * that spring) adds one more settle time.
 */
const SPRING_REFERENCE_DURATION_MS = 200;
const SPRING_SETTLE_MS = 600;
const MIN_SPRING_TIME_SCALE = 0.25;
/** Hard stop for precompute after the last zoom, should the springs never come to rest. */
const SETTLE_SAFETY_TAIL_MS = 10_000;
/** Floats stored per precomputed step: amount, center x, center y, activity. */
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

function multiplierRatio(value: number | undefined, defaultValue: number) {
	const clamped =
		typeof value === "number" && Number.isFinite(value)
			? Math.min(3, Math.max(0.25, value))
			: defaultValue;
	return clamped / defaultValue;
}

/** Time stretch for a zoom in/out duration: 1 at the Focused preset's 200 ms. */
export function getZoomSpringTimeScale(durationMs: number | undefined) {
	if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) return 1;
	return Math.max(
		MIN_SPRING_TIME_SCALE,
		1 + (durationMs - SPRING_REFERENCE_DURATION_MS) / SPRING_SETTLE_MS,
	);
}

/**
 * Cap's screen spring scaled by the camera multipliers (relative to Framelo's defaults)
 * and stretched in time by `timeScale` (k / s², c / s keeps the damping ratio).
 */
export function resolveZoomTimelineSpring(
	settings: Pick<
		ZoomTimelineSettings,
		| "cameraSpringStiffnessMultiplier"
		| "cameraSpringDampingMultiplier"
		| "cameraSpringMassMultiplier"
	>,
	timeScale = 1,
): SpringMassDamperConfig {
	const scale = Math.max(MIN_SPRING_TIME_SCALE, timeScale);
	return {
		tension:
			(CAP_SCREEN_MOVEMENT_SPRING.stiffness *
				multiplierRatio(
					settings.cameraSpringStiffnessMultiplier,
					DEFAULT_CAMERA_SPRING_MULTIPLIERS.stiffness,
				)) /
			(scale * scale),
		friction:
			(CAP_SCREEN_MOVEMENT_SPRING.damping *
				multiplierRatio(
					settings.cameraSpringDampingMultiplier,
					DEFAULT_CAMERA_SPRING_MULTIPLIERS.damping,
				)) /
			scale,
		mass:
			CAP_SCREEN_MOVEMENT_SPRING.mass *
			multiplierRatio(
				settings.cameraSpringMassMultiplier,
				DEFAULT_CAMERA_SPRING_MULTIPLIERS.mass,
			),
	};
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

interface PreparedRegion {
	startMs: number;
	endMs: number;
	amount: number;
	/** Travel-space center from the region's own focus. */
	center: { x: number; y: number };
	/** Cursor clusters for regions that follow the cursor; null keeps the region's focus. */
	clusters: ClickCluster[] | null;
	clustersTimeOrdered: boolean;
}

interface GlideWindow {
	startMs: number;
	endMs: number;
	amount: number;
}

interface StepTargets {
	amount: number;
	centerX: number;
	centerY: number;
	activity: number;
	segmentActive: boolean;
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
	private heldCenter = { x: 0.5, y: 0.5 };

	constructor(settings: ZoomTimelineSettings) {
		this.clipRegions =
			settings.clipRegions && settings.clipRegions.length > 0 ? settings.clipRegions : null;
		this.springIn = resolveZoomTimelineSpring(
			settings,
			getZoomSpringTimeScale(settings.zoomInDurationMs),
		);
		this.springOut = resolveZoomTimelineSpring(
			settings,
			getZoomSpringTimeScale(settings.zoomOutDurationMs),
		);

		const telemetry = settings.cursorTelemetry ?? [];
		const followCursor = settings.zoomClassicMode !== true && telemetry.length > 0;
		const telemetryOrdered = telemetry.every(
			(point, index) => index === 0 || telemetry[index - 1].timeMs <= point.timeMs,
		);
		const crop = createCropMap(settings.cropRegion);

		this.regions = settings.zoomRegions
			.filter(
				(region) =>
					Number.isFinite(region.startMs) &&
					Number.isFinite(region.endMs) &&
					region.endMs > region.startMs,
			)
			.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
			.map((region) => {
				const amount = Math.max(1, ZOOM_DEPTH_SCALES[region.depth] ?? 1);
				const center = {
					x: focusToTravelCenter(region.focus?.cx ?? 0.5, amount),
					y: focusToTravelCenter(region.focus?.cy ?? 0.5, amount),
				};
				if (!followCursor || region.mode === "manual") {
					return {
						startMs: region.startMs,
						endMs: region.endMs,
						amount,
						center,
						clusters: null,
						clustersTimeOrdered: true,
					};
				}
				const cursorStart = this.toCursorTimeMs(region.startMs);
				const cursorEnd = Math.max(cursorStart, this.toCursorTimeMs(region.endMs));
				const clusters = buildCursorClusters(
					telemetry,
					telemetryOrdered,
					cursorStart,
					cursorEnd,
					amount,
					crop,
				);
				return {
					startMs: region.startMs,
					endMs: region.endMs,
					amount,
					center,
					clusters: clusters.length > 0 ? clusters : null,
					clustersTimeOrdered: clusters.every(
						(cluster, index) =>
							index === 0 || clusters[index - 1].startTimeMs <= cluster.startTimeMs,
					),
				};
			});

		let runningMax = Number.NEGATIVE_INFINITY;
		this.maxEnds = this.regions.map((region) => {
			runningMax = Math.max(runningMax, region.endMs);
			return runningMax;
		});

		// "Glide between nearby zooms": hold the outgoing zoom through a short gap so the
		// camera pans straight to the next one instead of zooming out in between.
		this.glides = [];
		if (settings.connectZooms) {
			for (let index = 0; index < this.regions.length - 1; index += 1) {
				const current = this.regions[index];
				const next = this.regions[index + 1];
				const gapMs = next.startMs - current.endMs;
				if (gapMs > 0 && gapMs <= CHAINED_ZOOM_PAN_GAP_MS) {
					this.glides.push({
						startMs: current.endMs,
						endMs: next.startMs,
						amount: current.amount,
					});
				}
			}
			this.glides.sort((a, b) => a.startMs - b.startMs);
		}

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

	private targetsAt(timeMs: number): StepTargets {
		const region = this.activeRegionAt(timeMs);
		if (region) {
			let { x, y } = region.center;
			if (region.clusters) {
				const focus = clusterCenterAt(
					region.clusters,
					region.clustersTimeOrdered,
					this.toCursorTimeMs(timeMs),
				);
				if (focus) {
					x = snapToEdges(clampUnitOrCenter(focus.x), EDGE_SNAP_RATIO);
					y = snapToEdges(clampUnitOrCenter(focus.y), EDGE_SNAP_RATIO);
				}
			}
			return {
				amount: region.amount,
				centerX: x,
				centerY: y,
				activity: 1,
				segmentActive: true,
			};
		}
		const glide = this.glideAt(timeMs);
		return {
			amount: glide ? glide.amount : 1,
			// Hold the last framing so the outgoing shot stays anchored while zooming out.
			centerX: this.heldCenter.x,
			centerY: this.heldCenter.y,
			activity: glide ? 1 : 0,
			segmentActive: false,
		};
	}

	private pushSample(amount: number, centerX: number, centerY: number, activity: number) {
		if ((this.sampleCount + 1) * SAMPLE_STRIDE > this.samples.length) {
			const grown = new Float32Array(this.samples.length * 2);
			grown.set(this.samples);
			this.samples = grown;
		}
		const offset = this.sampleCount * SAMPLE_STRIDE;
		this.samples[offset] = amount;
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
		this.auxSim.position = { x: initial.amount, y: initial.activity };
		this.auxSim.target = { ...this.auxSim.position };
	}

	private advanceOneStep() {
		const centerSim = this.centerSim;
		const auxSim = this.auxSim;
		if (!centerSim || !auxSim) return;
		const stepMs = this.sampleCount * ZOOM_TIMELINE_STEP_MS;
		const targets = this.targetsAt(stepMs);
		if (targets.segmentActive) this.heldCenter = { x: targets.centerX, y: targets.centerY };

		// Zooming in (or holding a zoom) uses the zoom-in timing, zooming out the zoom-out one.
		const spring = targets.activity > 0 ? this.springIn : this.springOut;
		centerSim.setConfig(spring);
		auxSim.setConfig(spring);
		centerSim.target = { x: targets.centerX, y: targets.centerY };
		auxSim.target = { x: targets.amount, y: targets.activity };

		if (auxSim.position.x <= CENTER_PREAIM_MAX_AMOUNT) {
			centerSim.position = { x: targets.centerX, y: targets.centerY };
			centerSim.velocity = { x: 0, y: 0 };
		}
		centerSim.run(ZOOM_TIMELINE_STEP_MS);
		auxSim.run(ZOOM_TIMELINE_STEP_MS);

		// A sprung amount below 1 would show background around the frame ("bounce-out").
		if (auxSim.position.x < 1) {
			auxSim.position = { x: 1, y: auxSim.position.y };
			auxSim.velocity = { x: 0, y: auxSim.velocity.y };
		}

		this.pushSample(
			auxSim.position.x,
			centerSim.position.x,
			centerSim.position.y,
			auxSim.position.y,
		);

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
			amount: Math.max(1, lerp(0)),
			centerX: lerp(1),
			centerY: lerp(2),
			activity: Math.min(1, Math.max(0, lerp(3))),
		};
	}
}
