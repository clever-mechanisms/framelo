import type { TrimRegion } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { interpolateCursorPosition } from "@/lib/scene/model/cursorPosition";
import { clamp } from "@/lib/valueNormalization";
import { isCursorPressSample } from "./cursorMotion";
import { findLatestStableCursorType } from "./cursorSampling";

const LOOP_CURSOR_FREEZE_DURATION_MS = 670;
const LOOP_CURSOR_RETURN_STEPS = 20;
const LOOP_CURSOR_SETTLE_DURATION_MS = 120;
const CURSOR_TRAILING_MOVEMENT_EPSILON = 0.0015;

function findFirstStableCursorType(samples: CursorTelemetryPoint[]) {
	for (const sample of samples) {
		if (!sample.cursorType || isCursorPressSample(sample)) {
			continue;
		}

		return sample.cursorType;
	}

	return samples[0]?.cursorType ?? "arrow";
}

function easeOutQuint(progress: number) {
	return 1 - (1 - progress) ** 5;
}

function findLastMovingSampleTime(samples: CursorTelemetryPoint[]) {
	const last = samples.at(-1);
	if (last === undefined) {
		return 0;
	}

	for (let index = samples.length - 1; index > 0; index -= 1) {
		const curr = samples[index];
		const prev = samples[index - 1];
		const distance = Math.hypot(curr.cx - prev.cx, curr.cy - prev.cy);
		if (distance > CURSOR_TRAILING_MOVEMENT_EPSILON) {
			return curr.timeMs;
		}
	}

	return last.timeMs;
}

/**
 * Appends `samples` to `target`, remapping each sample's time linearly from the
 * source window onto the target window. Samples that land on or before the last
 * appended time replace that sample (keeping its time) so times stay increasing.
 */
function appendRemappedSamples(
	target: CursorTelemetryPoint[],
	samples: CursorTelemetryPoint[],
	mapping: {
		sourceStartMs: number;
		sourceDurationMs: number;
		targetStartMs: number;
		targetDurationMs: number;
	},
): void {
	for (const sample of samples) {
		const progress = clamp(
			(sample.timeMs - mapping.sourceStartMs) / mapping.sourceDurationMs,
			0,
			1,
		);
		const mappedTimeMs = Math.round(
			mapping.targetStartMs + mapping.targetDurationMs * progress,
		);
		const lastIndex = target.length - 1;

		if (mappedTimeMs <= target[lastIndex].timeMs) {
			target[lastIndex] = {
				...sample,
				timeMs: target[lastIndex].timeMs,
			};
			continue;
		}

		target.push({
			...sample,
			timeMs: mappedTimeMs,
		});
	}
}

/** Cursor type of a return-motion sample: the start type at the end, the return type at the start. */
function returnCursorTypeAt(
	progress: number,
	startingCursorType: CursorTelemetryPoint["cursorType"],
	returnStartCursorType: CursorTelemetryPoint["cursorType"],
): CursorTelemetryPoint["cursorType"] {
	if (progress >= 1) {
		return startingCursorType;
	}
	if (progress <= 0) {
		return returnStartCursorType;
	}
	return undefined;
}

export function buildLoopedCursorTelemetry(
	samples: CursorTelemetryPoint[],
	totalDurationMs: number,
	timelineStartMs = 0,
): CursorTelemetryPoint[] {
	if (!samples || samples.length === 0) {
		return [];
	}

	const timelineEndMs = Math.max(0, Math.round(totalDurationMs));
	const timelineStartClampedMs = clamp(Math.round(timelineStartMs), 0, timelineEndMs);
	if (timelineEndMs <= timelineStartClampedMs) {
		return samples;
	}

	const boundedSamples = samples.filter(
		(sample) => sample.timeMs >= timelineStartClampedMs && sample.timeMs <= timelineEndMs,
	);
	const lastSample = boundedSamples.at(-1);
	if (lastSample === undefined) {
		return samples;
	}

	const firstSample = boundedSamples[0];
	const maxFreezeWindowMs = timelineEndMs - firstSample.timeMs;
	if (maxFreezeWindowMs <= 1) {
		return boundedSamples;
	}

	const freezeDurationMs = Math.min(LOOP_CURSOR_FREEZE_DURATION_MS, maxFreezeWindowMs);
	const motionEndMs = timelineEndMs - freezeDurationMs;
	const clampedSettleDurationMs = Math.min(
		LOOP_CURSOR_SETTLE_DURATION_MS,
		Math.max(0, freezeDurationMs - 1),
	);
	const returnMotionDurationMs = Math.max(1, freezeDurationMs - clampedSettleDurationMs);
	const sourceStartMs = firstSample.timeMs;
	const sourceEndMs = Math.max(sourceStartMs, findLastMovingSampleTime(boundedSamples));
	const sourceDurationMs = Math.max(1, sourceEndMs - sourceStartMs);
	// Keep remapped times in source-time coordinates so cursor lookups
	// (which always use video.currentTime, i.e. source time) stay correct
	// even when the visible timeline window doesn't start at 0.
	const motionDurationMs = Math.max(1, motionEndMs - timelineStartClampedMs);
	const startingCursorType = findFirstStableCursorType(boundedSamples);
	const loopedSamples: CursorTelemetryPoint[] = [
		{
			...firstSample,
			timeMs: timelineStartClampedMs,
			interactionType: undefined,
			cursorType: startingCursorType,
		},
	];

	appendRemappedSamples(loopedSamples, boundedSamples, {
		sourceStartMs,
		sourceDurationMs,
		targetStartMs: timelineStartClampedMs,
		targetDurationMs: motionDurationMs,
	});

	const returnStartPoint = interpolateCursorPosition(loopedSamples, motionEndMs) ?? {
		cx: lastSample.cx,
		cy: lastSample.cy,
	};
	const returnStartCursorType = findLatestStableCursorType(loopedSamples, motionEndMs);
	const returnMotionStartMs = motionEndMs;

	for (let step = 0; step <= LOOP_CURSOR_RETURN_STEPS; step += 1) {
		const progress = step / LOOP_CURSOR_RETURN_STEPS;
		const easedProgress = easeOutQuint(progress);
		const timeMs = Math.round(returnMotionStartMs + returnMotionDurationMs * progress);
		loopedSamples.push({
			timeMs,
			cx: returnStartPoint.cx + (firstSample.cx - returnStartPoint.cx) * easedProgress,
			cy: returnStartPoint.cy + (firstSample.cy - returnStartPoint.cy) * easedProgress,
			interactionType: progress > 0 ? "move" : undefined,
			cursorType: returnCursorTypeAt(progress, startingCursorType, returnStartCursorType),
		});
	}

	if (clampedSettleDurationMs > 0) {
		const settleSteps = Math.max(
			2,
			Math.round(
				(clampedSettleDurationMs / LOOP_CURSOR_FREEZE_DURATION_MS) *
					LOOP_CURSOR_RETURN_STEPS,
			),
		);
		const settleStartMs = returnMotionStartMs + returnMotionDurationMs;

		for (let step = 1; step <= settleSteps; step += 1) {
			const progress = step / settleSteps;
			const timeMs = Math.round(settleStartMs + clampedSettleDurationMs * progress);
			loopedSamples.push({
				timeMs,
				cx: firstSample.cx,
				cy: firstSample.cy,
				interactionType: "move",
				cursorType: startingCursorType,
			});
		}
	}

	return loopedSamples;
}

export function getDisplayedTimelineWindowMs(totalDurationMs: number, trimRegions: TrimRegion[]) {
	const durationMs = Math.max(0, Math.round(totalDurationMs));
	if (durationMs <= 0) {
		return { startMs: 0, endMs: 0 };
	}

	if (!trimRegions || trimRegions.length === 0) {
		return { startMs: 0, endMs: durationMs };
	}

	const sortedTrimRegions = trimRegions
		.map((region) => ({
			startMs: clamp(Math.round(region.startMs), 0, durationMs),
			endMs: clamp(Math.round(region.endMs), 0, durationMs),
		}))
		.filter((region) => region.endMs > region.startMs)
		.sort((a, b) => a.startMs - b.startMs);

	if (sortedTrimRegions.length === 0) {
		return { startMs: 0, endMs: durationMs };
	}

	let cursorMs = 0;
	let firstVisibleStartMs: number | null = null;
	let lastVisibleEndMs = 0;

	for (const trimRegion of sortedTrimRegions) {
		if (trimRegion.startMs > cursorMs) {
			firstVisibleStartMs ??= cursorMs;
			lastVisibleEndMs = trimRegion.startMs;
		}
		cursorMs = Math.max(cursorMs, trimRegion.endMs);
	}

	if (cursorMs < durationMs) {
		firstVisibleStartMs ??= cursorMs;
		lastVisibleEndMs = durationMs;
	}

	const clampedEndMs = clamp(lastVisibleEndMs, 0, durationMs);
	const clampedStartMs = clamp(firstVisibleStartMs ?? 0, 0, clampedEndMs);
	return { startMs: clampedStartMs, endMs: clampedEndMs };
}
