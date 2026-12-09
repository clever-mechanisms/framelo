import type {
	AutonomousVisualEvent,
	SmartZoomRegionMetadata,
	SmartZoomTelemetryExtras,
	VisualOutcomeAnalysis,
} from "@/lib/scene/camera/smartZoomTypes";
import { edgeDistance, rectCenter } from "@/lib/scene/camera/visualOutcomeComponents";
import {
	analyzeDirtyRectOutcome,
	FULL_SCREEN_COVERAGE_THRESHOLD,
} from "@/lib/scene/camera/visualOutcomeDiff";
import type { AutoZoomSettings } from "./autoZoomPresets";
import { timeIndex } from "./clipTelemetryMapping";
import type { Interaction } from "./interactionExtraction";

export interface FramedInteraction extends Interaction, SmartZoomRegionMetadata {
	linkedToMs?: number;
}
export function popupAction(event: AutonomousVisualEvent): Interaction {
	return {
		kind: "popup",
		timeMs: event.timeMs,
		start: event.timeMs - 300,
		end: event.stableEndMs + 700,
		focus: event.focus,
		targetRect: event.bounds,
		importance: 5,
	};
}
function resolveOutcome(
	action: Interaction,
	extras: SmartZoomTelemetryExtras,
	decoded: ReadonlyMap<number, VisualOutcomeAnalysis>,
): VisualOutcomeAnalysis | undefined {
	const time = action.timeMs;
	const switches = extras.appSwitches ?? [];
	const next = switches[timeIndex(switches, time - 100)];
	if (next && next.timeMs <= time + 900)
		return {
			kind: "fullScreenTransition",
			bounds: null,
			focus: null,
			totalCoverage: 1,
			isSustainedMotion: false,
			confidence: 1,
			peakTimeMs: next.timeMs,
			source: "appSwitch",
		};
	const dirty = extras.dirtyRects;
	if (!dirty) return decoded.get(time);
	const windowStart = Math.floor(time / 100) * 100;
	const around = dirty.slice(timeIndex(dirty, windowStart), timeIndex(dirty, time + 900, true));
	return analyzeDirtyRectOutcome(around, time, action.focus);
}
function lowImportance(
	action: Interaction,
	outcome: VisualOutcomeAnalysis | undefined,
	settings: AutoZoomSettings,
) {
	if (action.hasTyping || action.kind !== "click") return false;
	const confirmed = outcome?.kind === "none" && outcome.source !== "none";
	if (action.departed && (confirmed || action.importance <= 2)) return true;
	const importance = action.importance - Number(confirmed);
	return importance < settings.minImportance;
}
function frame(
	action: Interaction,
	outcome: VisualOutcomeAnalysis | undefined,
	settings: AutoZoomSettings,
): FramedInteraction {
	const remote = outcome?.kind === "localRemoteResult";
	const visual = outcome?.bounds ?? undefined;
	const targetRect =
		action.kind === "drag" || (action.hasTyping && action.caretBounds && !remote)
			? action.targetRect
			: (visual ?? action.targetRect);
	const center = targetRect ? rectCenter(targetRect) : action.focus;
	const bias = targetRect && action.kind !== "drag" ? 0.14 : 0;
	const focus = {
		cx: center.cx * (1 - bias) + 0.5 * bias,
		cy: center.cy * (1 - bias) + 0.5 * bias,
	};
	const scale = targetRect
		? Math.min(
				settings.maxScale,
				Math.max(settings.minScale, 0.68 / Math.max(targetRect.width, targetRect.height)),
			)
		: settings.defaultScale;
	const kind = outcome?.kind ?? (action.kind === "popup" ? "localRemoteResult" : "none");
	const end = remote ? Math.max(action.end, action.timeMs + settings.maxHold) : action.end;
	return {
		...action,
		importance: action.importance + Number(Boolean(visual)),
		focus,
		scale,
		targetRect,
		source: "auto",
		visualOutcome: kind,
		end,
	};
}
function linkEffect(action: FramedInteraction, cause: Interaction, next: Interaction | undefined) {
	if (
		!next ||
		next.kind !== "click" ||
		!action.targetRect ||
		action.visualOutcome !== "localRemoteResult"
	)
		return;
	const delay = next.timeMs - action.timeMs;
	if (delay <= 0 || delay > 1650 || edgeDistance(next.focus, action.targetRect) > 0.18) return;
	// The effect click can be visually quiet once the dialog has already opened.
	next.targetRect ??= action.targetRect;
	next.importance = Math.max(next.importance, 5);
	action.linkedToMs = next.timeMs;
	action.focus = cause.focus;
	action.targetRect = cause.targetRect;
	action.end = Math.min(next.timeMs - 1, action.timeMs + 240);
}
export function resolveOutcomes(
	actions: Interaction[],
	extras: SmartZoomTelemetryExtras,
	decoded: ReadonlyMap<number, VisualOutcomeAnalysis>,
	settings: AutoZoomSettings,
) {
	const framed: FramedInteraction[] = [];
	const barriers = extras.appSwitches?.map((e) => e.timeMs) ?? [];
	const envelopes = extras.dirtyRects;
	for (const envelope of envelopes ?? []) {
		if (
			envelope.isFullScreenTransition ||
			envelope.totalCoverage >= FULL_SCREEN_COVERAGE_THRESHOLD
		)
			barriers.push(envelope.timeMs);
	}
	for (const [i, action] of actions.entries()) {
		const outcome = resolveOutcome(action, extras, decoded);
		if (outcome?.kind === "fullScreenTransition") {
			barriers.push(action.timeMs);
			continue;
		}
		if (!outcome?.bounds && lowImportance(action, outcome, settings)) continue;
		const candidate = frame(action, outcome, settings);
		linkEffect(candidate, action, actions[i + 1]);
		framed.push(candidate);
	}
	return { framed, barriers: barriers.sort((a, b) => a - b) };
}
