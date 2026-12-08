import { type ClipRegion, getClipSourceEndMs, getClipSourceStartMs } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";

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

function sourceEvents(cursor: readonly CursorTelemetryPoint[], keys: readonly number[]) {
	const ticks: ZoomActivityTick[] = keys.map((timeMs) => ({ timeMs, kind: "typing" }));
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

export function buildZoomActivityTicks(
	cursorTelemetry: readonly CursorTelemetryPoint[],
	keystrokeTimesMs: readonly number[] = [],
	clipRegions: readonly ClipRegion[] = [],
): ZoomActivityTick[] {
	const events = sourceEvents(cursorTelemetry, keystrokeTimesMs);
	// A source interval may appear several times after clip edits. Emit each visible occurrence.
	const ticks = clipRegions.length
		? clipRegions.flatMap((clip) => {
				const start = getClipSourceStartMs(clip);
				const end = getClipSourceEndMs(clip);
				const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
				return events
					.filter((e) => e.timeMs >= start && e.timeMs < end)
					.map((e) => ({
						kind: e.kind,
						timeMs: Math.round(clip.startMs + (e.timeMs - start) / speed),
					}));
			})
		: events;
	const last = { click: -Infinity, typing: -Infinity };
	return ticks
		.sort((a, b) => a.timeMs - b.timeMs)
		.filter((tick) => {
			if (tick.timeMs - last[tick.kind] < 180) return false;
			last[tick.kind] = tick.timeMs;
			return true;
		});
}
