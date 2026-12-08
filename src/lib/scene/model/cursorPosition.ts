import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
/**
 * Linearly interpolate the neighboring telemetry samples at a media timestamp.
 * Spans longer than `holdGapsLongerThanMs` hold the earlier sample instead.
 */
export function interpolateCursorPosition(
	samples: readonly Pick<CursorTelemetryPoint, "timeMs" | "cx" | "cy">[],
	timeMs: number,
	holdGapsLongerThanMs?: number,
): { cx: number; cy: number } | null {
	const last = samples?.at(-1);
	if (last === undefined) return null;

	if (timeMs <= samples[0].timeMs) {
		return { cx: samples[0].cx, cy: samples[0].cy };
	}

	if (timeMs >= last.timeMs) {
		return { cx: last.cx, cy: last.cy };
	}

	let lo = 0;
	let hi = samples.length - 1;
	while (lo < hi - 1) {
		const mid = (lo + hi) >> 1;
		if (samples[mid].timeMs <= timeMs) {
			lo = mid;
		} else {
			hi = mid;
		}
	}

	const a = samples[lo];
	const b = samples[hi];
	const span = b.timeMs - a.timeMs;
	if (span <= 0) return { cx: a.cx, cy: a.cy };
	// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/cursor_interpolation.rs
	if (holdGapsLongerThanMs !== undefined && span > holdGapsLongerThanMs) {
		return { cx: a.cx, cy: a.cy };
	}

	const t = (timeMs - a.timeMs) / span;
	return {
		cx: a.cx + (b.cx - a.cx) * t,
		cy: a.cy + (b.cy - a.cy) * t,
	};
}
