import { type ClipRegion, getClipSourceEndMs, getClipSourceStartMs } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { isTimelineMappedTelemetry } from "../../autoZoom/clipTelemetryMapping";

export interface ZoomActivityTick {
	timeMs: number;
	kind: "click" | "typing";
}
export interface ZoomLaneVisuals {
	zoomInDurationMs?: number;
	zoomOutDurationMs?: number;
	zoomActivityTicks?: readonly ZoomActivityTick[];
}

const clicks = new Set(["click", "double-click", "right-click", "middle-click"]);

function cursorEvents(cursor: readonly CursorTelemetryPoint[]) {
	const ticks: ZoomActivityTick[] = [];
	const ordered = cursor.every((p, i) => !i || cursor[i - 1].timeMs <= p.timeMs)
		? cursor
		: [...cursor].sort((a, b) => a.timeMs - b.timeMs);
	let text = false;
	for (const point of ordered) {
		if (!Number.isFinite(point.timeMs)) continue;
		if (clicks.has(point.interactionType ?? ""))
			ticks.push({ timeMs: point.timeMs, kind: "click" });
		if (point.cursorType === "text" && !text)
			ticks.push({ timeMs: point.timeMs, kind: "typing" });
		if (point.cursorType !== undefined) text = point.cursorType === "text";
	}
	return ticks.filter((tick) => Number.isFinite(tick.timeMs) && tick.timeMs >= 0);
}

function projectTicks(events: readonly ZoomActivityTick[], clipRegions: readonly ClipRegion[]) {
	if (!clipRegions.length) return [...events];
	// A source interval may appear several times after clip edits. Emit each visible occurrence.
	return clipRegions.flatMap((clip) => {
		const start = getClipSourceStartMs(clip);
		const end = getClipSourceEndMs(clip);
		const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
		return events
			.filter((e) => e.timeMs >= start && e.timeMs < end)
			.map((e) => ({
				kind: e.kind,
				timeMs: Math.round(clip.startMs + (e.timeMs - start) / speed),
			}));
	});
}

export function buildZoomActivityTicks(
	cursorTelemetry: readonly CursorTelemetryPoint[],
	keystrokeTimesMs: readonly number[] = [],
	clipRegions: readonly ClipRegion[] = [],
): ZoomActivityTick[] {
	const cursor = cursorEvents(cursorTelemetry);
	const mappedCursor = isTimelineMappedTelemetry(cursorTelemetry)
		? cursor
		: projectTicks(cursor, clipRegions);
	const keys = keystrokeTimesMs
		.filter((timeMs) => Number.isFinite(timeMs) && timeMs >= 0)
		.map((timeMs): ZoomActivityTick => ({ timeMs, kind: "typing" }));
	const mappedKeys = projectTicks(keys, clipRegions);
	const last = { click: -Infinity, typing: -Infinity };
	return [...mappedKeys, ...mappedCursor]
		.sort((a, b) => a.timeMs - b.timeMs)
		.filter((tick) => {
			if (tick.timeMs - last[tick.kind] < 180) return false;
			last[tick.kind] = tick.timeMs;
			return true;
		});
}
