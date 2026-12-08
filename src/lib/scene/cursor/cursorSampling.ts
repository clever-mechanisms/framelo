import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { isCursorPressSample } from "./cursorMotion";

// What the cursor shows at a time, read from its telemetry: the cursor type and the
// latest click (bounce and click-effect progress).

/**
 * Index of the last sample at or before `timeMs` in time-ordered samples, or 0 when
 * every sample is later. Binary search: it runs every preview and export frame.
 */
function findSampleIndexAtOrBefore(samples: CursorTelemetryPoint[], timeMs: number) {
	let lo = 0;
	let hi = samples.length - 1;
	while (lo < hi) {
		const mid = Math.ceil((lo + hi) / 2);
		if (samples[mid].timeMs <= timeMs) {
			lo = mid;
		} else {
			hi = mid - 1;
		}
	}
	return lo;
}

function findLatestSample(samples: CursorTelemetryPoint[], timeMs: number) {
	if (samples.length === 0) return null;
	const index = findSampleIndexAtOrBefore(samples, timeMs);
	return samples[index]?.timeMs <= timeMs ? samples[index] : null;
}

/** Latest click-type sample at or before `timeMs`. */
export function findLatestInteractionSample(samples: CursorTelemetryPoint[], timeMs: number) {
	if (samples.length === 0) return null;
	for (let index = findSampleIndexAtOrBefore(samples, timeMs); index >= 0; index -= 1) {
		const sample = samples[index];
		if (sample.timeMs > timeMs) {
			continue;
		}

		if (isCursorPressSample(sample)) {
			return sample;
		}
	}

	return null;
}

/** The cursor type at `timeMs`: the latest sample with a type, skipping presses. */
export function findLatestStableCursorType(samples: CursorTelemetryPoint[], timeMs: number) {
	// Skip click events only (not mouseup) to avoid transient re-type during clicks
	for (let index = findSampleIndexAtOrBefore(samples, timeMs); index >= 0; index -= 1) {
		const sample = samples[index];
		if (sample.timeMs > timeMs) {
			continue;
		}

		if (!sample.cursorType || isCursorPressSample(sample)) {
			continue;
		}

		return sample.cursorType;
	}

	return findLatestSample(samples, timeMs)?.cursorType ?? "arrow";
}

export function getCursorVisualState(
	samples: CursorTelemetryPoint[],
	timeMs: number,
	clickBounceDuration: number,
	clickEffectDurationMs: number,
) {
	const latestClick = findLatestInteractionSample(samples, timeMs);
	const interactionType = latestClick?.interactionType;
	const ageMs = latestClick ? Math.max(0, timeMs - latestClick.timeMs) : Number.POSITIVE_INFINITY;
	const clickEffectDelayMs = clickBounceDuration * 0.5;
	const clickEffectAgeMs = ageMs - clickEffectDelayMs;
	const isClickEvent = latestClick !== null && isCursorPressSample(latestClick);
	const clickBounceProgress =
		latestClick && isClickEvent && ageMs <= clickBounceDuration
			? 1 - ageMs / clickBounceDuration
			: 0;

	return {
		cursorType: findLatestStableCursorType(samples, timeMs),
		interactionType,
		clickSample: latestClick && isClickEvent ? latestClick : null,
		clickBounceProgress,
		clickProgress:
			latestClick &&
			isClickEvent &&
			clickEffectAgeMs >= 0 &&
			clickEffectAgeMs <= clickEffectDurationMs
				? 1 - clickEffectAgeMs / clickEffectDurationMs
				: 0,
	};
}
