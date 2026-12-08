import type { CursorTelemetryPoint } from "../model/cursor";
import type { CropRegion } from "../model/framing";
import type { ZoomFocus } from "../model/zoom";
import { createCropMap } from "./zoomCursorClusters";

function unit(value: number) {
	return Math.min(1, Math.max(0, value));
}

export function prepareGimbalTelemetry(
	points: readonly CursorTelemetryPoint[],
	cropRegion?: CropRegion,
) {
	const crop = createCropMap(cropRegion);
	return points
		.filter(
			(point) =>
				Number.isFinite(point.timeMs) &&
				Number.isFinite(point.cx) &&
				Number.isFinite(point.cy),
		)
		.map((point) => ({
			timeMs: point.timeMs,
			cx: unit(crop ? (point.cx - crop.offsetX) / crop.scaleX : point.cx),
			cy: unit(crop ? (point.cy - crop.offsetY) / crop.scaleY : point.cy),
		}))
		.sort((a, b) => a.timeMs - b.timeMs);
}

export function gimbalHalfSpan(amount: number, speed: number, halfRatio = 0.09) {
	return (halfRatio / amount) * (1 - 0.55 * Math.min(1, speed / 1.5));
}

export function followOverflow(focus: ZoomFocus, cursor: ZoomFocus, half: number): ZoomFocus {
	const follow = (center: number, point: number) =>
		Math.min(point + half, Math.max(point - half, center));
	return { cx: follow(focus.cx, cursor.cx), cy: follow(focus.cy, cursor.cy) };
}

/** Bounded, low-pass velocity in cropped UV per second. */
class CursorVelocity {
	x = 0;
	y = 0;
	get speed() {
		return Math.hypot(this.x, this.y);
	}
	update(previous: ZoomFocus, next: ZoomFocus, dt: number) {
		if (dt <= 0) return;
		const vx = (next.cx - previous.cx) / dt;
		const vy = (next.cy - previous.cy) / dt;
		const limit = 4 / Math.max(4, Math.hypot(vx, vy));
		const blend = -Math.expm1(-dt / 0.055);
		this.x += (limit * vx - this.x) * blend;
		this.y += (limit * vy - this.y) * blend;
	}
}

export class ZoomGimbal {
	private readonly cursorVelocity = new CursorVelocity();
	private readonly trackingVelocity = new CursorVelocity();
	private previousCursor: ZoomFocus | null = null;
	private lastMs = 0;
	private approaching = true;
	private unpredicted: ZoomFocus;
	constructor(
		public focus: ZoomFocus,
		private readonly approachEnd: number,
	) {
		this.unpredicted = focus;
	}
	get speed() {
		return this.cursorVelocity.speed;
	}
	track(cursor: ZoomFocus, timeMs: number, amount: number) {
		const dt = (timeMs - this.lastMs) / 1000;
		this.cursorVelocity.update(this.previousCursor ?? cursor, cursor, dt);
		this.previousCursor = cursor;
		this.lastMs = timeMs;
		const half = gimbalHalfSpan(amount, this.speed);
		if (this.approaching) {
			const distance = Math.max(
				Math.abs(cursor.cx - this.focus.cx),
				Math.abs(cursor.cy - this.focus.cy),
			);
			this.approaching = timeMs < this.approachEnd && distance > half;
			if (this.approaching) return this.focus;
		}
		// Estimate lead from motion that actually crosses the deadzone. Idle jitter then has
		// zero predictive velocity, and steady travel keeps advancing on every sample.
		const next = followOverflow(this.unpredicted, cursor, half);
		this.trackingVelocity.update(this.unpredicted, next, dt);
		this.unpredicted = next;
		const lead = 0.11 * Math.min(1, this.trackingVelocity.speed / 0.25);
		this.focus = followOverflow(
			this.focus,
			{
				cx: unit(cursor.cx + this.trackingVelocity.x * lead),
				cy: unit(cursor.cy + this.trackingVelocity.y * lead),
			},
			half,
		);
		return this.focus;
	}
}
