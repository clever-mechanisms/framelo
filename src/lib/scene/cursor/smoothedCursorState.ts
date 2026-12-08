import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { interpolateCursorPosition } from "@/lib/scene/model/cursorPosition";
import {
	type CursorViewportRect,
	projectCursorPositionToViewport,
} from "@/lib/scene/model/cursorViewport";
import {
	type CursorSpringTuning,
	createSpringState,
	getCursorSpringConfig,
	resetSpringState,
	stepSpringValue,
} from "../camera/motionSmoothing";
import { resolveCursorMotionTarget } from "./cursorMotion";
import type { CursorRenderConfig } from "./cursorRenderConfig";
import { getCursorFreezeStartMs } from "./cursorVisibility";

// The cursor position the overlay draws: a spring chasing the telemetry, held still
// through the end freeze.

/** Raw telemetry the cursor spring aims along (lag cancellation, click look-ahead). */
export interface CursorMotionSource {
	samples: CursorTelemetryPoint[];
	sourceCrop?: CursorViewportRect["sourceCrop"];
}

// Long enough for the cursor spring to forget where it started, so a seek into the end
// freeze lands where playback stops the cursor.
const CURSOR_FREEZE_SETTLE_MS = 2000;
const CURSOR_FREEZE_SETTLE_STEP_MS = 1000 / 60;

function getProjectedCursorTarget(motion: CursorMotionSource, timeMs: number) {
	const target = interpolateCursorPosition(motion.samples, timeMs) ?? { cx: 0.5, cy: 0.5 };
	return projectCursorPositionToViewport(target, motion.sourceCrop);
}

/**
 * Manages a smoothed cursor state that chases the interpolated target.
 */
export class SmoothedCursorState {
	public x = 0.5;
	public y = 0.5;
	public trail: Array<{ x: number; y: number }> = [];
	private smoothingFactor: number;
	private springTuning: CursorSpringTuning;
	private readonly trailLength: number;
	private initialized = false;
	private lastTimeMs: number | null = null;
	private leadMs: number | null = null;
	private holdingFreeze = false;
	private readonly xSpring = createSpringState(0.5);
	private readonly ySpring = createSpringState(0.5);

	constructor(
		config: Pick<CursorRenderConfig, "smoothingFactor" | "trailLength" | "springTuning">,
	) {
		this.smoothingFactor = config.smoothingFactor;
		this.springTuning = config.springTuning;
		this.trailLength = config.trailLength;
	}

	/** True while the cursor holds still in the end freeze (see `getCursorFreezeStartMs`). */
	get isHoldingFreeze() {
		return this.holdingFreeze;
	}

	update(targetX: number, targetY: number, timeMs: number, motion?: CursorMotionSource): void {
		if (this.holdFreeze(timeMs, motion, true)) {
			return;
		}

		if (!this.initialized) {
			this.placeAt(targetX, targetY, timeMs);
			return;
		}

		if (this.smoothingFactor <= 0 || (this.lastTimeMs !== null && timeMs < this.lastTimeMs)) {
			this.snapTo(targetX, targetY, timeMs);
			return;
		}

		this.step(targetX, targetY, timeMs, motion);
	}

	/** Jumps to the target without smoothing; inside the end freeze, to where the cursor stops. */
	snap(targetX: number, targetY: number, timeMs: number, motion?: CursorMotionSource): void {
		if (!this.holdFreeze(timeMs, motion, false)) {
			this.snapTo(targetX, targetY, timeMs);
		}
	}

	private step(targetX: number, targetY: number, timeMs: number, motion?: CursorMotionSource) {
		this.trail.unshift({ x: this.x, y: this.y });
		if (this.trail.length > this.trailLength) {
			this.trail.length = this.trailLength;
		}

		const deltaMs =
			this.lastTimeMs === null ? 1000 / 60 : Math.max(1, timeMs - this.lastTimeMs);
		this.lastTimeMs = timeMs;

		let springConfig = getCursorSpringConfig(this.smoothingFactor, this.springTuning);
		const motionTarget = motion
			? resolveCursorMotionTarget(motion.samples, timeMs, deltaMs, springConfig, this.leadMs)
			: null;
		if (motionTarget) {
			const projected = projectCursorPositionToViewport(motionTarget, motion?.sourceCrop);
			targetX = projected.cx;
			targetY = projected.cy;
			springConfig = motionTarget.springConfig;
			this.leadMs = motionTarget.leadMs;
		}
		this.x = stepSpringValue(this.xSpring, targetX, deltaMs, springConfig);
		this.y = stepSpringValue(this.ySpring, targetY, deltaMs, springConfig);
	}

	/**
	 * Inside the end freeze the cursor stops where the spring is at the freeze start and
	 * stays exactly there, however the frames around it are stepped. Returns false
	 * outside the freeze.
	 */
	// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/lib.rs
	// (cursor_time_for_interpolation). Cap samples its precomputed cursor at
	// min(time, stop time); this spring is stepped frame by frame, so it is stepped up
	// to the freeze start and then held.
	private holdFreeze(
		timeMs: number,
		motion: CursorMotionSource | undefined,
		continuous: boolean,
	) {
		const freezeStartMs =
			motion && this.smoothingFactor > 0
				? getCursorFreezeStartMs(motion.samples, timeMs)
				: null;
		if (freezeStartMs === null || !motion) {
			this.holdingFreeze = false;
			return false;
		}

		if (!this.holdingFreeze) {
			if (
				continuous &&
				this.initialized &&
				this.lastTimeMs !== null &&
				this.lastTimeMs <= freezeStartMs
			) {
				if (this.lastTimeMs < freezeStartMs) {
					const target = getProjectedCursorTarget(motion, freezeStartMs);
					this.step(target.cx, target.cy, freezeStartMs, motion);
				}
			} else {
				// No frame led up to the freeze start (seek, cut or first frame): replay the
				// spring through the seconds before it to land where playback stops.
				const settled = this.getSettledFreezePosition(freezeStartMs, motion);
				this.snapTo(settled.x, settled.y, freezeStartMs);
			}
			this.xSpring.velocity = 0;
			this.ySpring.velocity = 0;
			this.holdingFreeze = true;
		}
		this.lastTimeMs = timeMs;
		return true;
	}

	private getSettledFreezePosition(freezeStartMs: number, motion: CursorMotionSource) {
		const settle = new SmoothedCursorState({
			smoothingFactor: this.smoothingFactor,
			springTuning: this.springTuning,
			trailLength: 0,
		});
		const startMs = freezeStartMs - CURSOR_FREEZE_SETTLE_MS;
		const start = getProjectedCursorTarget(motion, startMs);
		settle.snapTo(start.cx, start.cy, startMs);
		for (
			let timeMs = startMs + CURSOR_FREEZE_SETTLE_STEP_MS;
			timeMs < freezeStartMs;
			timeMs += CURSOR_FREEZE_SETTLE_STEP_MS
		) {
			const target = getProjectedCursorTarget(motion, timeMs);
			settle.step(target.cx, target.cy, timeMs, motion);
		}
		const target = getProjectedCursorTarget(motion, freezeStartMs);
		settle.step(target.cx, target.cy, freezeStartMs, motion);
		return { x: settle.x, y: settle.y };
	}

	setSmoothingFactor(smoothingFactor: number): void {
		this.smoothingFactor = smoothingFactor;
	}

	setSpringTuning(springTuning: CursorSpringTuning): void {
		this.springTuning = springTuning;
	}

	snapTo(targetX: number, targetY: number, timeMs: number): void {
		this.holdingFreeze = false;
		this.leadMs = null;
		this.placeAt(targetX, targetY, timeMs);
	}

	/** Puts the cursor at the target with the springs at rest there and no trail. */
	private placeAt(targetX: number, targetY: number, timeMs: number): void {
		this.x = targetX;
		this.y = targetY;
		this.initialized = true;
		this.lastTimeMs = timeMs;
		this.xSpring.value = targetX;
		this.ySpring.value = targetY;
		this.xSpring.velocity = 0;
		this.ySpring.velocity = 0;
		this.xSpring.initialized = true;
		this.ySpring.initialized = true;
		this.trail = [];
	}

	reset(): void {
		this.initialized = false;
		this.lastTimeMs = null;
		this.leadMs = null;
		this.holdingFreeze = false;
		this.trail = [];
		resetSpringState(this.xSpring, this.x);
		resetSpringState(this.ySpring, this.y);
	}
}
