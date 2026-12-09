import type { VisionFrameAnalysis } from "../../../../shared/ipc/contract/vision";
import type { CursorTelemetryPoint } from "../model/cursor";
import {
	clampFocusToDepth,
	DEFAULT_ZOOM_DEPTH,
	type ZoomDepth,
	type ZoomFocus,
	type ZoomRegion,
} from "../model/zoom";
import { cursorDwellCandidates, dwellNear, type EditorialDwellCandidate } from "./editorialDwell";
import {
	buildSpeechClauses,
	type DeicticHit,
	detectDeicticCues,
	type SpeechClause,
	type SpeechCue,
} from "./speechClauses";
import { matchSpokenLabelsToVision, nearestVisionFrame } from "./spokenLabelMatch";
import { framingForLabel, snapZoomToVisionEdges } from "./visionEdgeSnap";

type EditorialZoomProvenance =
	| "speech-paced"
	| "deictic-boost"
	| "ocr-matched"
	| "edge-snapped"
	| "created-from-speech";
interface EditorialZoomCandidate extends ZoomRegion {
	confidence?: number;
}
export interface EditorialZoomRegion extends ZoomRegion {
	provenance: EditorialZoomProvenance[];
	matchedLabel?: string;
}

export interface EditorialAiZoomOptions {
	minPauseGapMs?: number;
	maxClauseLeadInMs?: number;
	maxPauseExtendMs?: number;
	enableDeicticBoost?: boolean;
	enableOcrLabelFraming?: boolean;
	enableEdgeSnapping?: boolean;
	defaultDepth?: ZoomDepth;
}

interface PlanInput {
	totalMs: number;
	cues: readonly SpeechCue[];
	candidates?: readonly EditorialZoomCandidate[];
	dwellCandidates?: readonly EditorialDwellCandidate[];
	cursorTelemetry?: readonly CursorTelemetryPoint[];
	visionFrames?: readonly VisionFrameAnalysis[];
	options?: EditorialAiZoomOptions;
}

export interface EditorialAiZoomPlan {
	regions: EditorialZoomRegion[];
	deicticHits: DeicticHit[];
	summary: {
		totalRegions: number;
		speechPacedCount: number;
		deicticBoostedCount: number;
		ocrMatchedCount: number;
		edgeSnappedCount: number;
		createdFromSpeechCount: number;
		visionFramesUsed: number;
	};
}

function tag(region: EditorialZoomRegion, source: EditorialZoomProvenance) {
	if (!region.provenance.includes(source)) region.provenance.push(source);
}

export function paceZoomRegionToSpeech(
	region: ZoomRegion,
	clauses: readonly SpeechClause[],
	options: EditorialAiZoomOptions,
	minStart: number,
	maxEnd: number,
) {
	const onset = clauses.find((c) => region.startMs >= c.startMs && region.startMs <= c.endMs);
	const clause = clauses.find((c) => region.endMs > c.startMs && region.endMs < c.endMs);
	let { startMs, endMs } = region;
	if (onset && startMs - onset.startMs <= (options.maxClauseLeadInMs ?? 650))
		startMs = onset.startMs;
	if (clause) endMs = Math.min(clause.endMs + 120, endMs + (options.maxPauseExtendMs ?? 2400));
	return { startMs: Math.max(minStart, startMs), endMs: Math.min(maxEnd, endMs) };
}

function nearestRegion(
	regions: EditorialZoomRegion[],
	span: { startMs: number; endMs: number },
	limit: number,
) {
	let best: EditorialZoomRegion | undefined;
	let shortest = Infinity;
	for (const region of regions) {
		const gap = Math.max(0, region.startMs - span.endMs, span.startMs - region.endMs);
		const distance = Math.abs((region.startMs + region.endMs - span.startMs - span.endMs) / 2);
		if (gap <= limit && (gap < limit || distance < shortest)) {
			best = region;
			limit = gap;
			shortest = distance;
		}
	}
	return best;
}

function newSpeechRegion(
	clause: Pick<SpeechClause, "startMs" | "endMs">,
	focus: ZoomFocus,
	depth: ZoomDepth,
	ids: Set<string>,
): EditorialZoomRegion {
	const base = "speech-zoom-" + clause.startMs;
	let id = base;
	for (let suffix = 2; ids.has(id); suffix++) id = base + "-" + suffix;
	ids.add(id);
	return {
		id,
		startMs: clause.startMs,
		endMs: clause.endMs + 120,
		focus,
		depth,
		mode: "manual",
		provenance: ["created-from-speech", "speech-paced"],
	};
}

function boostDeictic(
	hits: DeicticHit[],
	regions: EditorialZoomRegion[],
	input: PlanInput,
	ids: Set<string>,
) {
	const dwells = [
		...(input.dwellCandidates ?? []),
		...cursorDwellCandidates(input.cursorTelemetry ?? []),
	];
	for (const hit of hits) {
		let region = nearestRegion(regions, hit, 1200);
		if (!region) {
			const dwell = dwellNear(hit, dwells);
			if (!dwell) continue;
			region = newSpeechRegion(
				hit.clause,
				dwell.focus,
				input.options?.defaultDepth ?? DEFAULT_ZOOM_DEPTH,
				ids,
			);
			regions.push(region);
		}
		tag(region, "deictic-boost");
		region.startMs = Math.min(region.startMs, hit.endMs);
		if (region.endMs < hit.clause.endMs) region.endMs = hit.clause.endMs + 120;
	}
}

function refineLabel(
	region: EditorialZoomRegion,
	label: NonNullable<ReturnType<typeof matchSpokenLabelsToVision>>,
	frame: VisionFrameAnalysis,
	confidence = 1,
) {
	const framing = framingForLabel(label.block.rect, frame);
	if (
		Math.hypot(framing.focus.cx - region.focus.cx, framing.focus.cy - region.focus.cy) > 0.36 &&
		confidence >= 0.6 &&
		!region.provenance.includes("deictic-boost")
	)
		return;
	Object.assign(region, framing, {
		scale: undefined,
		mode: "manual",
		matchedLabel: label.block.text,
	});
	tag(region, "ocr-matched");
}

function frameLabels(
	clauses: SpeechClause[],
	regions: EditorialZoomRegion[],
	input: PlanInput,
	ids: Set<string>,
	used: Set<VisionFrameAnalysis>,
) {
	const confidences = new Map(input.candidates?.map((r) => [r.id, r.confidence]));
	for (const clause of clauses) {
		const hint = nearestRegion(regions, clause, 0);
		const label = matchSpokenLabelsToVision(
			clause,
			input.visionFrames ?? [],
			used,
			hint?.focus,
		);
		if (!label) continue;
		let region = nearestRegion(regions, label.phrase, 0);
		if (!region) {
			if (!label.canCreate) continue;
			const { focus, depth } = framingForLabel(label.block.rect, label.frame);
			const left = regions.reduce(
				(start, r) =>
					r.endMs < label.phrase.startMs ? Math.max(start, r.endMs + 60) : start,
				clause.startMs,
			);
			region = newSpeechRegion(
				{ ...clause, startMs: Math.min(left, label.phrase.startMs) },
				focus,
				depth,
				ids,
			);
			regions.push(region);
		}
		refineLabel(region, label, label.frame, confidences.get(region.id));
	}
}

function finalizeTiming(
	regions: EditorialZoomRegion[],
	clauses: SpeechClause[],
	totalMs: number,
	options: EditorialAiZoomOptions,
	originals: Map<string, EditorialZoomCandidate>,
) {
	const sorted = regions
		.filter((r) => r.startMs < totalMs && r.endMs > 0 && r.endMs > r.startMs)
		.sort((a, b) => a.startMs - b.startMs);
	const result: EditorialZoomRegion[] = [];
	for (const [i, r] of sorted.entries()) {
		const prevEnd = result.at(-1)?.endMs;
		const minStart =
			prevEnd === undefined ? 0 : Math.max(prevEnd, Math.min(r.startMs, prevEnd + 60));
		const original = originals.get(r.id) ?? r;
		const nextStart = sorted[i + 1]?.startMs;
		const maxEnd =
			nextStart === undefined
				? totalMs
				: Math.min(totalMs, Math.max(nextStart - 60, Math.min(original.endMs, nextStart)));
		const limit = Math.min(maxEnd, original.endMs + (options.maxPauseExtendMs ?? 2400));
		const paced = paceZoomRegionToSpeech(r, clauses, options, minStart, limit);
		if (paced.endMs <= paced.startMs) continue;
		const baselineStart = Math.max(original.startMs, minStart);
		const baselineEnd = Math.min(original.endMs, maxEnd);
		if (paced.startMs < baselineStart || paced.endMs > baselineEnd) tag(r, "speech-paced");
		result.push({ ...r, ...paced, focus: clampFocusToDepth(r.focus, r.depth) });
	}
	return result;
}

function snapRegion(
	region: EditorialZoomRegion,
	frames: readonly VisionFrameAnalysis[],
	used: Set<VisionFrameAnalysis>,
) {
	const frame = nearestVisionFrame(frames, (region.startMs + region.endMs) / 2);
	if (!frame) return;
	used.add(frame);
	const snapped = snapZoomToVisionEdges(region, frame);
	if (snapped === region) return;
	const nextScale = snapped.depth !== region.depth ? undefined : snapped.scale;
	Object.assign(region, snapped, { scale: nextScale, mode: "manual" });
	tag(region, "edge-snapped");
}

export function buildEditorialAiZoomPlan(input: PlanInput): EditorialAiZoomPlan {
	const options = input.options ?? {};
	const clauses = buildSpeechClauses(input.cues, options.minPauseGapMs);
	const deicticHits = detectDeicticCues(clauses);
	const regions: EditorialZoomRegion[] = (input.candidates ?? []).map(
		({ confidence: _confidence, ...r }) => ({ ...r, provenance: [] }),
	);
	const ids = new Set(regions.map((r) => r.id));
	const used = new Set<VisionFrameAnalysis>();
	if (deicticHits.length && options.enableDeicticBoost !== false)
		boostDeictic(deicticHits, regions, input, ids);
	if (options.enableOcrLabelFraming !== false && input.visionFrames?.length)
		frameLabels(clauses, regions, input, ids, used);
	const originals = new Map(input.candidates?.map((r) => [r.id, r]));
	const final = finalizeTiming(regions, clauses, input.totalMs, options, originals);
	if (options.enableEdgeSnapping !== false)
		for (const r of final) snapRegion(r, input.visionFrames ?? [], used);
	const count = (source: EditorialZoomProvenance) =>
		final.filter((r) => r.provenance.includes(source)).length;
	return {
		regions: final,
		deicticHits,
		summary: {
			totalRegions: final.length,
			speechPacedCount: count("speech-paced"),
			deicticBoostedCount: count("deictic-boost"),
			ocrMatchedCount: count("ocr-matched"),
			edgeSnappedCount: count("edge-snapped"),
			createdFromSpeechCount: count("created-from-speech"),
			visionFramesUsed: used.size,
		},
	};
}
