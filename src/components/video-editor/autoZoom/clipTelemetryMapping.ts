import {
	type ClipTimingRange,
	getClipSourceEndMs,
	getClipSourceStartMs,
	sortClipRegions,
} from "@/lib/clipTiming";
import type { KeystrokeEvent } from "@/lib/keystrokes";
import type {
	ExtendedCursorTelemetryPoint,
	SmartZoomTelemetryExtras,
} from "@/lib/scene/camera/smartZoomTypes";

export type ZoomClip = Omit<ClipTimingRange, "speed"> & { speed?: number };
const boundaryOwners = new WeakMap<object, number>();
const mapped = new WeakSet<readonly object[]>();
export function isTimelineMappedTelemetry(samples: readonly object[]) {
	return mapped.has(samples);
}

export function normalizedClip(clip: ZoomClip): ClipTimingRange {
	const speed = clip.speed ?? 1;
	return { ...clip, speed: Number.isFinite(speed) && speed > 0 ? speed : 1 };
}

export function findClipBoundsForTime(timeMs: number, clips: readonly ZoomClip[]) {
	const inside = clips.find((clip) => timeMs >= clip.startMs && timeMs < clip.endMs);
	if (inside) return inside;
	const last = sortClipRegions(clips).at(-1);
	return last && last.endMs > last.startMs && timeMs === last.endMs ? last : undefined;
}

export function timeIndex(events: readonly { timeMs: number }[], time: number, afterEqual = false) {
	let lo = 0;
	let hi = events.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (events[mid].timeMs < time || (afterEqual && events[mid].timeMs === time)) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

function projectClip<T extends { timeMs: number }>(
	events: T[],
	clip: ClipTimingRange,
	last: boolean,
) {
	const start = getClipSourceStartMs(clip);
	const end = getClipSourceEndMs(clip);
	const result: T[] = [];
	if (end <= start) return result;
	for (let i = timeIndex(events, start); i < events.length; i++) {
		const event = events[i];
		if (event.timeMs > end || (!last && event.timeMs === end)) break;
		const timeMs = Math.round(clip.startMs + (event.timeMs - start) / clip.speed);
		const projected = { ...event, timeMs };
		if (timeMs === clip.endMs) boundaryOwners.set(projected, clip.startMs);
		result.push(projected);
	}
	return result;
}

/** Rounding a sped-up frame onto a cut must not transfer its interaction to the next clip. */
export function eventsInClip<T extends { timeMs: number }>(
	events: T[] | undefined,
	clip: ZoomClip,
	last: boolean,
) {
	if (!events) return undefined;
	return events
		.slice(timeIndex(events, clip.startMs), timeIndex(events, clip.endMs, true))
		.filter((event) => {
			const owner = boundaryOwners.get(event);
			if (owner !== undefined) return owner === clip.startMs;
			return last || event.timeMs < clip.endMs;
		});
}

function project<T extends { timeMs: number }>(
	events: T[],
	clips: readonly ZoomClip[],
	totalMs?: number,
): T[] {
	if (isTimelineMappedTelemetry(events)) return events;
	const sorted = events
		.filter((e) => Number.isFinite(e.timeMs))
		.sort((a, b) => a.timeMs - b.timeMs);
	const projected = clips.length
		? sortClipRegions(clips).flatMap((clip, i) =>
				projectClip(sorted, normalizedClip(clip), i === clips.length - 1),
			)
		: sorted;
	const result =
		totalMs === undefined
			? projected
			: projected.filter((e) => e.timeMs >= 0 && e.timeMs <= totalMs);
	mapped.add(result);
	return result;
}
export function mapCursorTelemetryToTimeline(
	samples: ExtendedCursorTelemetryPoint[],
	clips: readonly ZoomClip[],
	totalMs?: number,
) {
	return project(samples, clips, totalMs);
}
export function mapKeystrokesToTimeline(
	events: KeystrokeEvent[],
	clips: readonly ZoomClip[],
	totalMs?: number,
) {
	return project(events, clips, totalMs);
}
export function mapTelemetryExtrasToTimeline(
	extras: SmartZoomTelemetryExtras,
	clips: readonly ZoomClip[],
	totalMs?: number,
): SmartZoomTelemetryExtras {
	const { scrollEvents, appSwitches, dirtyRects } = extras;
	return {
		scrollEvents: scrollEvents && project(scrollEvents, clips, totalMs),
		appSwitches: appSwitches && project(appSwitches, clips, totalMs),
		dirtyRects: dirtyRects && project(dirtyRects, clips, totalMs),
	};
}
