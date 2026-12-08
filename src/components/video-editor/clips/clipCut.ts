// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/timeline-utils.ts
// (cutClipSegmentsForRange / rippleDeleteAllTracks) and apps/desktop/src/routes/editor/captions.ts
// (mapSourceRangeToEdited). Cap works in seconds; Framelo clips and cues are in milliseconds.

import {
	type ClipAnchoredRegions,
	packClipSequence,
	resequenceClips,
} from "@/lib/scene/model/clipSequence";
import {
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
	sortClipRegions,
} from "@/lib/scene/model/clips";

/** A span of the recording (source time, ms). */
export interface SourceRange {
	startMs: number;
	endMs: number;
}

/** Where a source range lands on the timeline inside one clip. */
export interface TimelineCutRange {
	clipId: string;
	/** Timeline position (ms, unrounded). */
	startMs: number;
	endMs: number;
	/** The part of the source range this clip plays (ms). */
	sourceStartMs: number;
	sourceEndMs: number;
}

/** The timeline state a cut edits: the clip sequence and every region tied to timeline time. */
export interface ClipCutState extends ClipAnchoredRegions {
	clipRegions: ClipRegion[];
}

export type ClipCutResult<T extends ClipCutState> =
	| { status: "unchanged" }
	/** The cut would remove all footage; nothing was changed. */
	| { status: "empty-timeline" }
	| {
			status: "cut";
			state: T;
			/** Timeline time removed (ms). */
			removedMs: number;
			/** Timeline ranges that were cut, in timeline order (before the cut). */
			cutRanges: TimelineCutRange[];
			/** Clip id created by a split -> the clip it was split from. */
			clipOrigins: Record<string, string>;
	  };

/** Cap merges mapped output ranges that touch within 0.0001 s. */
const OUTPUT_RANGE_MERGE_TOLERANCE_MS = 0.0001 * 1000;
/** Cap skips cuts, and drops clip remainders, of 0.001 s or less. */
const MIN_CUT_MS = 0.001 * 1000;

function safeSpeed(clip: ClipRegion): number {
	return Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
}

/** Sort and merge overlapping or touching source ranges; drops empty or invalid ones. */
export function mergeSourceRanges(ranges: readonly SourceRange[]): SourceRange[] {
	const sorted = ranges
		.filter(
			(range) =>
				Number.isFinite(range.startMs) &&
				Number.isFinite(range.endMs) &&
				range.endMs > range.startMs,
		)
		.map((range) => ({ startMs: range.startMs, endMs: range.endMs }))
		.sort((left, right) => left.startMs - right.startMs);
	const merged: SourceRange[] = [];
	for (const range of sorted) {
		const last = merged.at(-1);
		if (last && range.startMs <= last.endMs) {
			last.endMs = Math.max(last.endMs, range.endMs);
		} else {
			merged.push(range);
		}
	}
	return merged;
}

/**
 * Map a source range to the timeline ranges it occupies. A range can map to none (already
 * cut), one, or several (split, reordered or repeated clips) ranges.
 */
export function mapSourceRangeToTimeline(
	range: SourceRange,
	clips: readonly ClipRegion[],
): TimelineCutRange[] {
	return sortClipRegions([...clips]).flatMap((clip) => {
		const clipSourceStart = getClipSourceStartMs(clip);
		const clipSourceEnd = getClipSourceEndMs(clip);
		const sourceStartMs = Math.max(range.startMs, clipSourceStart);
		const sourceEndMs = Math.min(range.endMs, clipSourceEnd);
		if (sourceEndMs <= sourceStartMs) return [];
		const speed = safeSpeed(clip);
		return [
			{
				clipId: clip.id,
				startMs: Math.min(
					clip.endMs,
					clip.startMs + (sourceStartMs - clipSourceStart) / speed,
				),
				endMs: Math.min(clip.endMs, clip.startMs + (sourceEndMs - clipSourceStart) / speed),
				sourceStartMs,
				sourceEndMs,
			},
		];
	});
}

/** Timeline ranges for many source ranges, merged per clip when they touch (Cap: tol 0.0001 s). */
export function mapSourceRangesToTimeline(
	ranges: readonly SourceRange[],
	clips: readonly ClipRegion[],
): TimelineCutRange[] {
	const mapped = mergeSourceRanges(ranges)
		.flatMap((range) => mapSourceRangeToTimeline(range, clips))
		.sort((left, right) => left.startMs - right.startMs);
	const merged: TimelineCutRange[] = [];
	for (const range of mapped) {
		const last = merged.at(-1);
		if (
			last &&
			last.clipId === range.clipId &&
			range.startMs <= last.endMs + OUTPUT_RANGE_MERGE_TOLERANCE_MS
		) {
			last.endMs = Math.max(last.endMs, range.endMs);
			last.sourceEndMs = Math.max(last.sourceEndMs, range.sourceEndMs);
		} else {
			merged.push({ ...range });
		}
	}
	return merged;
}

const CUT_MARKER_ID = "\u0000transcript-cut";

/**
 * Remove one timeline range from its clip. Returns the clips before the cut, re-tiled so the
 * removed span is its own (marker) clip, and the packed sequence after it; ripple helpers map
 * regions from the first to the second exactly as for any other sequence edit.
 */
function cutOneRange(
	clips: ClipRegion[],
	range: TimelineCutRange,
	createId: () => string,
): { before: ClipRegion[]; after: ClipRegion[]; newId: string | null } | null {
	const clip = clips.find((candidate) => candidate.id === range.clipId);
	if (!clip) return null;
	const cutStart = Math.max(clip.startMs, Math.min(clip.endMs, Math.round(range.startMs)));
	const cutEnd = Math.max(cutStart, Math.min(clip.endMs, Math.round(range.endMs)));
	if (cutEnd - cutStart <= 0) return null;

	const keepsLeft = cutStart - clip.startMs > MIN_CUT_MS;
	const keepsRight = clip.endMs - cutEnd > MIN_CUT_MS;
	const left: ClipRegion | null = keepsLeft ? { ...clip, endMs: cutStart } : null;
	const rightId = keepsLeft ? createId() : clip.id;
	const right: ClipRegion | null = keepsRight
		? {
				...clip,
				id: rightId,
				startMs: cutEnd,
				endMs: clip.endMs,
				sourceStartMs: Math.round(range.sourceEndMs),
			}
		: null;
	const markerStart = left ? cutStart : clip.startMs;
	const markerEnd = right ? cutEnd : clip.endMs;
	const marker: ClipRegion = {
		...clip,
		id: CUT_MARKER_ID,
		startMs: markerStart,
		endMs: markerEnd,
		sourceStartMs: getClipSourceStartMs(clip) + (markerStart - clip.startMs) * safeSpeed(clip),
	};
	const kept = [left, right].filter((piece): piece is ClipRegion => piece !== null);
	const before = clips.flatMap((candidate) =>
		candidate.id === clip.id
			? [...(left ? [left] : []), marker, ...(right ? [right] : [])]
			: [candidate],
	);
	const after = packClipSequence(
		sortClipRegions(
			clips.flatMap((candidate) => (candidate.id === clip.id ? kept : [candidate])),
		),
	);
	return { before, after, newId: left && right ? rightId : null };
}

/**
 * Cut source spans out of the edit: every clip that plays part of a range is split and the
 * part dropped, later clips close the gap, and zoom, annotation (incl. blur masks and their
 * keyframes) and audio regions ripple with the clips. Captions are stored in source time and follow on their own.
 * The whole edit is returned at once so callers commit it as one history entry.
 */
export function cutSourceRanges<T extends ClipCutState>(
	project: T,
	ranges: readonly SourceRange[],
	options: { createId: () => string },
): ClipCutResult<T> {
	const cutRanges = mapSourceRangesToTimeline(ranges, project.clipRegions);
	if (cutRanges.length === 0) return { status: "unchanged" };

	let edit: ClipCutState = { ...project, clipRegions: sortClipRegions(project.clipRegions) };
	const clipOrigins: Record<string, string> = {};
	const applied: TimelineCutRange[] = [];
	const durationBefore = Math.max(0, ...edit.clipRegions.map((clip) => clip.endMs));

	// Reverse timeline order: a cut only moves what follows it, so earlier ranges stay valid.
	for (const range of [...cutRanges].reverse()) {
		if (range.endMs - range.startMs <= MIN_CUT_MS) continue;
		const step = cutOneRange(edit.clipRegions, range, options.createId);
		if (!step) continue;
		if (step.after.length === 0) return { status: "empty-timeline" };
		if (step.newId) clipOrigins[step.newId] = clipOrigins[range.clipId] ?? range.clipId;
		// Mask keyframes (B8) are relative to the annotation start and follow the footage too.
		edit = resequenceClips(edit, step.before, step.after);
		applied.unshift(range);
	}
	if (applied.length === 0) return { status: "unchanged" };

	const durationAfter = Math.max(0, ...edit.clipRegions.map((clip) => clip.endMs));
	return {
		status: "cut",
		state: { ...project, ...edit },
		removedMs: Math.max(0, durationBefore - durationAfter),
		cutRanges: applied,
		clipOrigins,
	};
}
