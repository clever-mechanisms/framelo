import { getClipSourceStartMs, sortClipRegions } from "@/lib/clipTiming";
import type { KeystrokeEvent } from "@/lib/keystrokes";
import type {
	ExtendedCursorTelemetryPoint,
	SmartAutoZoomPreset,
	SmartZoomRegionMetadata,
	SmartZoomTelemetryExtras,
	VideoFrameSampler,
	VisualOutcomeAnalysis,
} from "@/lib/scene/camera/smartZoomTypes";
import {
	analyzeVisualOutcomes,
	detectAutonomousVisualEvents,
	FrameBudget,
} from "@/lib/scene/camera/visualOutcomeDiff";
import type { ZoomFocus, ZoomMode } from "@/lib/scene/model/zoom";
import { AUTO_ZOOM_PRESETS, type AutoZoomSettings } from "./autoZoomPresets";
import {
	eventsInClip,
	mapCursorTelemetryToTimeline,
	mapKeystrokesToTimeline,
	mapTelemetryExtrasToTimeline,
	normalizedClip,
	type ZoomClip,
} from "./clipTelemetryMapping";
import { extractInteractions, type Interaction, isExplicitClick } from "./interactionExtraction";
import { type FramedInteraction, popupAction, resolveOutcomes } from "./outcomeResolution";

interface Span {
	start: number;
	end: number;
}
export interface SuggestedZoomRegion extends Span, SmartZoomRegionMetadata {
	focus: ZoomFocus;
	waypoints?: ZoomFocus[];
	mode?: ZoomMode;
}
export interface InteractionZoomSuggestionResult {
	status: "ok" | "no-telemetry" | "no-interactions" | "no-slots";
	suggestions: SuggestedZoomRegion[];
}
export interface SmartAutoZoomOptions {
	cursorTelemetry: ExtendedCursorTelemetryPoint[];
	totalMs: number;
	defaultDurationMs?: number;
	reservedSpans?: Span[];
	spacingMs?: number;
	mergeGapMs?: number;
	padMs?: number;
	clipRegions?: ZoomClip[];
	keystrokeEvents?: KeystrokeEvent[];
	telemetryExtras?: SmartZoomTelemetryExtras;
	preset?: SmartAutoZoomPreset;
	frameSampler?: VideoFrameSampler;
	signal?: AbortSignal;
}
interface Segment {
	clip: ZoomClip;
	actions: Interaction[];
	extras: SmartZoomTelemetryExtras;
	clicks: ExtendedCursorTelemetryPoint[];
	outcomes: Map<number, VisualOutcomeAnalysis>;
}
function prepare(input: SmartAutoZoomOptions) {
	const { clipRegions = [], totalMs } = input;
	const settings = AUTO_ZOOM_PRESETS[input.preset ?? "balanced"];
	const samples = mapCursorTelemetryToTimeline(input.cursorTelemetry, clipRegions, totalMs);
	const keys = mapKeystrokesToTimeline(input.keystrokeEvents ?? [], clipRegions, totalMs);
	const extras = mapTelemetryExtrasToTimeline(input.telemetryExtras ?? {}, clipRegions, totalMs);
	const clips = clipRegions.length
		? sortClipRegions(clipRegions)
		: [{ startMs: 0, endMs: totalMs }];
	const segments = clips.map((clip, i) => {
		const last = i === clips.length - 1;
		const local = {
			scrollEvents: eventsInClip(extras.scrollEvents, clip, last),
			appSwitches: eventsInClip(extras.appSwitches, clip, last),
			dirtyRects: input.telemetryExtras?.dirtyRects?.length
				? eventsInClip(extras.dirtyRects, clip, last)
				: undefined,
		};
		const cursor = (eventsInClip(samples, clip, last) ?? [])
			.filter((s) => Number.isFinite(s.cx) && Number.isFinite(s.cy))
			.map((s) => ({
				...s,
				cx: Math.min(1, Math.max(0, s.cx)),
				cy: Math.min(1, Math.max(0, s.cy)),
			}));
		return {
			clip,
			extras: local,
			actions: extractInteractions(
				cursor,
				eventsInClip(keys, clip, last) ?? [],
				local,
				totalMs,
				settings,
			),
			clicks: cursor.filter(isExplicitClick),
			outcomes: new Map<number, VisualOutcomeAnalysis>(),
		};
	});
	return {
		segments,
		settings,
		hasTelemetry: keys.length > 0 || samples.length >= 2 || samples.some(isExplicitClick),
	};
}
function suggest(action: FramedInteraction): SuggestedZoomRegion {
	const { start, end, focus, scale, targetRect, visualOutcome, waypoints } = action;
	return {
		start: Math.round(start),
		end: Math.round(end),
		focus,
		scale,
		targetRect,
		visualOutcome,
		source: "auto",
		mode:
			waypoints || (action.kind === "click" && !targetRect && !action.linkedToMs)
				? "auto"
				: "manual",
		waypoints,
	};
}
interface Cluster {
	region: SuggestedZoomRegion;
	anchor: ZoomFocus;
	last: FramedInteraction;
	importance: number;
}
function mergeable(
	group: Cluster,
	action: FramedInteraction,
	gap: number,
	settings: AutoZoomSettings,
) {
	return (
		!group.last.linkedToMs &&
		!action.linkedToMs &&
		action.timeMs - group.last.timeMs <= gap &&
		Math.hypot(action.focus.cx - group.anchor.cx, action.focus.cy - group.anchor.cy) <=
			settings.clusterMaxDist
	);
}
function extend(group: Cluster, action: FramedInteraction) {
	const start = group.region.start,
		end = Math.max(group.region.end, action.end);
	if (action.importance > group.importance) {
		group.region = suggest(action);
		group.importance = action.importance;
	}
	group.region.start = start;
	group.region.end = end;
	group.last = action;
}
function boundsForAction(
	action: FramedInteraction,
	barriers: number[],
	clip: ZoomClip,
	input: SmartAutoZoomOptions,
) {
	let lower = clip.startMs,
		upper = Math.min(clip.endMs, input.totalMs);
	for (const b of barriers) {
		if (b <= action.timeMs) lower = Math.max(lower, b + BREATH_MS - 350);
		else {
			upper = Math.min(upper, b - 350);
			break;
		}
	}
	const pad = input.padMs;
	const start = Math.max(lower, pad === undefined ? action.start : action.timeMs - pad);
	const end = Math.min(upper, pad === undefined ? action.end : action.timeMs + pad);
	return { ...action, start, end };
}
const BREATH_MS = 1400; // Longer than the camera's chained-pan window.
function groupsForSegment(
	segment: Segment,
	settings: AutoZoomSettings,
	input: SmartAutoZoomOptions,
) {
	const { framed, barriers } = resolveOutcomes(
		segment.actions,
		segment.extras,
		segment.outcomes,
		settings,
	);
	const groups: Cluster[] = [];
	for (const candidate of framed) {
		const action = boundsForAction(candidate, barriers, segment.clip, input);
		if (action.end <= action.start) continue;
		const prev = groups.at(-1);
		if (
			prev &&
			mergeable(prev, action, input.mergeGapMs ?? settings.clusterGapMs, settings) &&
			!barriers.some((b) => b >= prev.last.timeMs && b <= action.timeMs)
		) {
			if (
				Math.max(prev.region.end, action.end) - prev.region.start <=
				settings.maxUnbrokenZoomMs
			) {
				extend(prev, action);
				continue;
			}
			prev.region.end = Math.min(prev.region.end, action.start - BREATH_MS);
		}
		if (prev) separate(prev, action, input.spacingMs ?? settings.spacingMs);
		groups.push({
			region: suggest(action),
			anchor: action.focus,
			last: action,
			importance: action.importance,
		});
	}
	const windows = groups.flatMap((g) => splitLongHold(g.region, settings.maxUnbrokenZoomMs));
	return limitConnectedRegions(windows, settings.maxUnbrokenZoomMs);
}
function separate(prev: Cluster, action: FramedInteraction, spacing: number) {
	if (prev.last.linkedToMs === action.timeMs) {
		action.start = Math.max(prev.region.end + 1, action.start);
		return;
	}
	if (action.start >= prev.region.end + spacing) return;
	const boundary = Math.round((prev.last.timeMs + action.timeMs) / 2);
	prev.region.end = Math.min(prev.region.end, boundary);
	action.start = Math.max(action.start, prev.region.end + spacing);
}
function limitConnectedRegions(windows: SuggestedZoomRegion[], limit: number) {
	const kept: SuggestedZoomRegion[] = [];
	let chainStart = 0;
	for (const next of windows) {
		const previous = kept.at(-1);
		if (!previous || next.start - previous.end >= BREATH_MS) chainStart = next.start;
		if (next.end - chainStart > limit) {
			const cutoff = next.start - BREATH_MS;
			while (kept.length && kept[kept.length - 1].start >= cutoff) kept.pop();
			const tail = kept.at(-1);
			if (tail) tail.end = Math.min(tail.end, cutoff);
			chainStart = next.start;
		}
		kept.push(next);
	}
	return kept;
}
function splitLongHold(region: SuggestedZoomRegion, limit: number) {
	const regions: SuggestedZoomRegion[] = [];
	for (let start = region.start; start < region.end; start += limit + BREATH_MS) {
		regions.push({ ...region, start, end: Math.min(region.end, start + limit) });
	}
	return regions;
}
type Prepared = ReturnType<typeof prepare>;
function finish(input: SmartAutoZoomOptions, prepared: Prepared): InteractionZoomSuggestionResult {
	const windows = prepared.segments.flatMap((s) => groupsForSegment(s, prepared.settings, input));
	const suggestions = windows.filter(
		(w) => !input.reservedSpans?.some((span) => span.end > w.start && span.start < w.end),
	);
	if (suggestions.length) return { status: "ok", suggestions };
	if (input.totalMs <= 0 || windows.length) return { status: "no-slots", suggestions };
	return { status: prepared.hasTelemetry ? "no-interactions" : "no-telemetry", suggestions };
}
export function buildInteractionZoomSuggestions(
	input: SmartAutoZoomOptions,
): InteractionZoomSuggestionResult {
	return finish(input, prepare(input));
}
async function decodeSegment(segment: Segment, sampler: VideoFrameSampler, budget: FrameBudget) {
	const clip = normalizedClip(segment.clip);
	const sourceStart = getClipSourceStartMs(clip);
	const projected: VideoFrameSampler = {
		sampleFrame: (t) => sampler.sampleFrame(sourceStart + (t - clip.startMs) * clip.speed),
	};
	segment.outcomes = await analyzeVisualOutcomes(segment.actions, projected, budget, clip);
	const times = new Set([...segment.actions, ...segment.clicks].map((a) => a.timeMs));
	const idleBoundaries = Array.from(times, (timeMs) => ({ timeMs, focus: { cx: 0.5, cy: 0.5 } }));
	const events = await detectAutonomousVisualEvents(
		idleBoundaries,
		segment.outcomes,
		projected,
		clip.endMs,
		budget,
		clip.startMs,
	);
	segment.actions.push(...events.map(popupAction));
	segment.actions.sort((a, b) => a.timeMs - b.timeMs);
}
export async function buildSmartAutoZoomSuggestions(
	input: SmartAutoZoomOptions,
): Promise<InteractionZoomSuggestionResult> {
	const prepared = prepare(input);
	if (
		input.frameSampler &&
		!input.telemetryExtras?.dirtyRects?.length &&
		!input.signal?.aborted
	) {
		const budget = new FrameBudget(input.signal);
		for (const segment of prepared.segments) {
			if (input.signal?.aborted) break;
			await decodeSegment(segment, input.frameSampler, budget);
		}
	}
	return finish(input, prepared);
}
