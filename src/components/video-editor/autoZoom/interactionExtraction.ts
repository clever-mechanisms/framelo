import type { KeystrokeEvent } from "@/lib/keystrokes";
import type {
	NormalizedRect,
	ExtendedCursorTelemetryPoint as Sample,
	SmartZoomTelemetryExtras,
} from "@/lib/scene/camera/smartZoomTypes";
import { rectCenter } from "@/lib/scene/camera/visualOutcomeComponents";
import type { ZoomFocus } from "@/lib/scene/model/zoom";
import type { AutoZoomSettings } from "./autoZoomPresets";

import { timeIndex } from "./clipTelemetryMapping";

const clickTypes = new Set(["click", "mousedown", "double-click", "right-click", "middle-click"]);
const noiseRoles = new Set(["AXScrollBar", "AXGrowArea", "AXSplitter", "AXRuler"]);
export function isExplicitClick(sample: Sample) {
	return clickTypes.has(sample.interactionType ?? "");
}
export interface Interaction {
	kind: "click" | "drag" | "typing" | "shortcut" | "popup";
	timeMs: number;
	start: number;
	end: number;
	focus: ZoomFocus;
	importance: number;
	targetRect?: NormalizedRect;
	caretBounds?: NormalizedRect;
	waypoints?: ZoomFocus[];
	departed?: boolean;
	hasTyping?: boolean;
}
function distance(a: ZoomFocus, b: ZoomFocus) {
	return Math.hypot(a.cx - b.cx, a.cy - b.cy);
}
function isSuppressed(sample: Sample, totalMs: number, extras: SmartZoomTelemetryExtras) {
	const target = sample.semanticTarget;
	if (sample.inBounds === false || target?.isNoise || noiseRoles.has(target?.role ?? ""))
		return true;
	if (totalMs > 1500 && totalMs - sample.timeMs <= 600) return true;
	const scroll = extras.scrollEvents ?? [];
	return scroll
		.slice(timeIndex(scroll, sample.timeMs - 250), timeIndex(scroll, sample.timeMs + 250, true))
		.some(
			(event) => Math.hypot(event.deltaX, event.deltaY) >= 4 || (event.velocity ?? 0) >= 20,
		);
}
function lead(samples: Sample[], index: number, maxLead: number) {
	const click = samples[index];
	for (let i = index - 1; i >= 0; i--) {
		const dt = click.timeMs - samples[i].timeMs;
		if (dt > 650) break;
		const dist = distance(click, samples[i]);
		if (dt > 0 && dist > 0.04 && (1000 * dist) / dt > 0.58)
			return Math.max(300, Math.min(dt, maxLead));
	}
	return 350;
}
function dragPath(samples: Sample[], index: number) {
	const down = samples[index];
	if (!["click", "mousedown"].includes(down.interactionType ?? "")) return;
	for (let i = index + 1; i < samples.length; i++) {
		const sample = samples[i];
		if (sample.timeMs - down.timeMs > 8000 || isExplicitClick(sample)) break;
		if (sample.interactionType !== "mouseup") continue;
		if (distance(sample, down) >= 0.025) return samples.slice(index, i + 1);
		break;
	}
}
function frameDrag(click: Interaction, path: Sample[]): Interaction {
	let x0 = 1,
		y0 = 1,
		x1 = 0,
		y1 = 0;
	for (const { cx, cy } of path) {
		x0 = Math.min(x0, cx);
		y0 = Math.min(y0, cy);
		x1 = Math.max(x1, cx);
		y1 = Math.max(y1, cy);
	}
	const targetRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
	const large = Math.max(targetRect.width, targetRect.height) > 0.14;
	const count = Math.min(4, path.length);
	const waypoints = large
		? Array.from({ length: count }, (_, i) => {
				const { cx, cy } = path[Math.round((i * (path.length - 1)) / (count - 1))];
				return { cx, cy };
			})
		: undefined;
	return {
		...click,
		kind: "drag",
		importance: 5,
		focus: rectCenter(targetRect),
		targetRect,
		waypoints,
		end: path[path.length - 1].timeMs + 700,
	};
}
function departed(samples: Sample[], index: number) {
	const click = samples[index];
	for (let i = index + 1; i < samples.length; i++) {
		const sample = samples[i];
		if (sample.timeMs - click.timeMs > 260 || isExplicitClick(sample)) break;
		if (distance(sample, click) > 0.16) return true;
	}
	return false;
}
function changedShape(samples: Sample[], index: number) {
	const click = samples[index];
	for (let i = index - 1; i >= 0 && click.timeMs - samples[i].timeMs <= 400; i--) {
		if (samples[i].cursorType && click.cursorType && samples[i].cursorType !== click.cursorType)
			return true;
	}
	return false;
}
function clickImportance(sample: Sample, shapeChanged: boolean) {
	if (sample.interactionType === "double-click" || sample.interactionType === "right-click")
		return 4;
	if (
		sample.semanticTarget &&
		!["AXWindow", "AXGroup", "AXUnknown", "AXApplication"].includes(sample.semanticTarget.role)
	)
		return 4;
	if (shapeChanged || sample.cursorType === "pointer") return 3;
	return 2;
}
function exploresMenu(samples: Sample[], index: number) {
	const click = samples[index];
	let moves = 0;
	for (let i = index + 1; i < samples.length; i++) {
		const point = samples[i],
			elapsed = point.timeMs - click.timeMs;
		if (elapsed > 1200 || isExplicitClick(point)) break;
		if (elapsed < 100 || point.interactionType === "mouseup") continue;
		moves++;
		const dy = point.cy - click.cy;
		if (moves >= 3 && dy > 0.03 && dy < 0.28 && dy > 1.5 * Math.abs(point.cx - click.cx))
			return true;
	}
	return false;
}
function clickInteraction(
	samples: Sample[],
	index: number,
	settings: AutoZoomSettings,
): Interaction {
	const sample = samples[index],
		target = sample.semanticTarget;
	const importance = clickImportance(sample, changedShape(samples, index));
	const extended =
		importance >= 4 || sample.cursorType === "text" || exploresMenu(samples, index);
	const click: Interaction = {
		kind: "click",
		timeMs: sample.timeMs,
		start: sample.timeMs - lead(samples, index, settings.maxLead),
		end: sample.timeMs + (extended ? settings.maxHold : settings.minHold),
		focus: { cx: sample.cx, cy: sample.cy },
		importance,
		targetRect: target?.containerBounds ?? target?.bounds,
		caretBounds: target?.caretBounds,
		departed: departed(samples, index),
	};
	const path = dragPath(samples, index);
	return path ? frameDrag(click, path) : click;
}
function isShortcut(key: KeystrokeEvent) {
	const meta = key.modifiers.includes("meta");
	return (
		(meta || key.modifiers.includes("ctrl")) &&
		(key.code === "KeyK" || key.code === "KeyP" || (meta && key.code === "Space"))
	);
}
function keyAction(timeMs: number, kind: "shortcut" | "typing", focus: ZoomFocus): Interaction {
	return { kind, timeMs, focus, start: timeMs - 300, end: timeMs + 1500, importance: 5 };
}
function burstWindows(keys: KeystrokeEvent[]) {
	const bursts: { first: number; last: number }[] = [];
	let first = 0;
	for (let i = 0; i < keys.length; i++) {
		if (i && keys[i].timeMs - keys[i - 1].timeMs > 1500) first = i;
		if (i - first < 2 || keys[i].timeMs - keys[i - 2].timeMs > 1500) continue;
		const start = keys[i - 2].timeMs;
		while (i + 1 < keys.length && keys[i + 1].timeMs - keys[i].timeMs <= 1500) i++;
		bursts.push({ first: start, last: keys[i].timeMs });
		first = i + 1;
	}
	return bursts;
}
function attachTyping(actions: Interaction[], samples: Sample[], keys: KeystrokeEvent[]) {
	const printable = keys.filter(
		(k) => [...k.key].length === 1 && !k.modifiers.some((m) => m === "ctrl" || m === "meta"),
	);
	const standalone: Interaction[] = [];
	for (const burst of burstWindows(printable)) {
		const prior = actions[timeIndex(actions, burst.first, true) - 1];
		const cursor = samples[timeIndex(samples, burst.first, true) - 1];
		const linked = prior && burst.first - prior.timeMs <= 2200;
		const action = linked
			? prior
			: keyAction(
					burst.first,
					"typing",
					cursor ? { cx: cursor.cx, cy: cursor.cy } : { cx: 0.5, cy: 0.5 },
				);
		action.hasTyping = true;
		action.end = Math.max(linked ? action.end : 0, burst.last + 900);
		const caret = action.caretBounds ?? cursor?.semanticTarget?.caretBounds;
		if (caret) {
			action.caretBounds = caret;
			action.targetRect = caret;
		}
		if (!linked) standalone.push(action);
	}
	actions.push(...standalone);
}
export function extractInteractions(
	samples: Sample[],
	keys: KeystrokeEvent[],
	extras: SmartZoomTelemetryExtras,
	totalMs: number,
	settings: AutoZoomSettings,
) {
	const actions: Interaction[] = [];
	for (let i = 0; i < samples.length; i++) {
		if (isExplicitClick(samples[i]) && !isSuppressed(samples[i], totalMs, extras))
			actions.push(clickInteraction(samples, i, settings));
	}
	const downs = keys.filter((k) => k.type === "down");
	for (const key of downs.filter(isShortcut))
		actions.push(keyAction(key.timeMs, "shortcut", { cx: 0.5, cy: 0.36 }));
	actions.sort((a, b) => a.timeMs - b.timeMs);
	attachTyping(actions, samples, downs);
	return actions.sort((a, b) => a.timeMs - b.timeMs);
}
