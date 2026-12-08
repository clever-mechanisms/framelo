import { dedupeByTime, hasMaskKeyframes } from "@/lib/scene/model/annotationMaskTypes";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { ClipAnchoredRegions } from "@/lib/scene/model/clipSequence";
import {
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
	sortClipRegions,
} from "@/lib/scene/model/clips";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { clamp } from "@/lib/valueNormalization";

interface SourceSpeedSlice {
	sourceStartMs: number;
	sourceEndMs: number;
	speed: number;
}

interface ClipSpeedFoldMapping {
	before: ClipRegion;
	pieces: ClipRegion[];
}

export interface FoldedLegacySpeedRegionsResult extends ClipAnchoredRegions {
	clipRegions: ClipRegion[];
	speedRegions: SpeedRegion[];
	/** Pairs of `[newClipId, originalClipId]` for clips split while folding speed regions. */
	clipIdOrigins: Array<[newId: string, originId: string]>;
}

function safeSpeed(clip: ClipRegion): number {
	return Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
}

function sliceClipBySpeedRegions(
	clip: ClipRegion,
	speedRegions: readonly SpeedRegion[],
): SourceSpeedSlice[] {
	const clipSourceStart = getClipSourceStartMs(clip);
	const clipSourceEnd = getClipSourceEndMs(clip);
	const clipSpeed = safeSpeed(clip);
	const overlapping = speedRegions
		.filter((sr) => sr.startMs < clipSourceEnd && sr.endMs > clipSourceStart)
		.sort((left, right) => left.startMs - right.startMs);

	if (overlapping.length === 0) {
		return [{ sourceStartMs: clipSourceStart, sourceEndMs: clipSourceEnd, speed: clipSpeed }];
	}

	const rawSlices: SourceSpeedSlice[] = [];
	let cursor = clipSourceStart;
	for (const sr of overlapping) {
		const srStart = Math.max(sr.startMs, clipSourceStart);
		const srEnd = Math.min(sr.endMs, clipSourceEnd);
		if (cursor < srStart) {
			rawSlices.push({ sourceStartMs: cursor, sourceEndMs: srStart, speed: clipSpeed });
		}
		const effectiveStart = Math.max(cursor, srStart);
		if (srEnd > effectiveStart) {
			rawSlices.push({ sourceStartMs: effectiveStart, sourceEndMs: srEnd, speed: sr.speed });
		}
		cursor = Math.max(cursor, srEnd);
	}
	if (cursor < clipSourceEnd) {
		rawSlices.push({ sourceStartMs: cursor, sourceEndMs: clipSourceEnd, speed: clipSpeed });
	}
	return mergeAdjacentSpeedSlices(rawSlices);
}

function mergeAdjacentSpeedSlices(slices: readonly SourceSpeedSlice[]): SourceSpeedSlice[] {
	const merged: SourceSpeedSlice[] = [];
	for (const slice of slices) {
		if (slice.sourceEndMs <= slice.sourceStartMs) continue;
		const previous = merged[merged.length - 1];
		if (previous && previous.speed === slice.speed) {
			previous.sourceEndMs = slice.sourceEndMs;
		} else {
			merged.push({ ...slice });
		}
	}
	return merged;
}

function allocateSplitClipId(baseId: string, index: number, usedIds: Set<string>): string {
	let suffix = index;
	let candidate = `${baseId}-speed-${suffix}`;
	while (usedIds.has(candidate)) {
		suffix += 1;
		candidate = `${baseId}-speed-${suffix}`;
	}
	usedIds.add(candidate);
	return candidate;
}

function findPieceForSourceMs(pieces: readonly ClipRegion[], sourceMs: number): ClipRegion {
	const matched = pieces.find(
		(piece) => sourceMs >= getClipSourceStartMs(piece) && sourceMs < getClipSourceEndMs(piece),
	);
	if (matched) return matched;
	return sourceMs <= getClipSourceStartMs(pieces[0]) ? pieces[0] : pieces[pieces.length - 1];
}

function mapFoldedTimelineTime(
	timeMs: number,
	mappings: readonly ClipSpeedFoldMapping[],
	beforeEnd: number,
	afterEnd: number,
): number {
	const owner =
		mappings.find(({ before }) => timeMs >= before.startMs && timeMs < before.endMs) ??
		mappings.find(({ before }) => timeMs === before.endMs);
	if (owner) {
		const sourceMs =
			getClipSourceStartMs(owner.before) +
			(timeMs - owner.before.startMs) * safeSpeed(owner.before);
		const target = findPieceForSourceMs(owner.pieces, sourceMs);
		const targetSourceStart = getClipSourceStartMs(target);
		return Math.round(
			clamp(
				target.startMs + (sourceMs - targetSourceStart) / safeSpeed(target),
				target.startMs,
				target.endMs,
			),
		);
	}
	if (timeMs >= beforeEnd) return Math.round(afterEnd + timeMs - beforeEnd);
	const following = mappings.find(({ before }) => before.startMs >= timeMs);
	return following ? following.pieces[0].startMs : afterEnd;
}

function remapFoldedAnnotation(
	region: AnnotationRegion,
	mapTime: (timeMs: number) => number,
): AnnotationRegion {
	const startMs = mapTime(region.startMs);
	const endMs = Math.max(startMs + 1, mapTime(region.endMs));
	const mapped = { ...region, startMs, endMs };
	const mask = mapped.mask;
	if (!mask || !hasMaskKeyframes(mask)) return mapped;
	const { position, size, intensity } = mask.keyframes;
	const durationMs = Math.max(0, mapped.endMs - mapped.startMs);
	const remapKeys = <T extends { timeMs: number }>(keys: readonly T[]) =>
		dedupeByTime(
			keys.map((key) => ({
				...key,
				timeMs: clamp(
					Math.round(mapTime(region.startMs + key.timeMs) - mapped.startMs),
					0,
					durationMs,
				),
			})),
		);
	return {
		...mapped,
		mask: {
			...mask,
			keyframes: {
				position: remapKeys(position),
				size: remapKeys(size),
				intensity: remapKeys(intensity),
			},
		},
	};
}

/**
 * Folds legacy source-timed `speedRegions` into `clipRegions` (splitting clips at overlapping
 * speed-region boundaries so `clip.speed` becomes the single truth for speed) and remaps
 * anchored regions onto the resulting timeline.
 */
export function foldLegacySpeedRegions(
	edit: ClipAnchoredRegions,
	clips: ClipRegion[],
	speedRegions: SpeedRegion[],
): FoldedLegacySpeedRegionsResult {
	if (clips.length === 0 || speedRegions.length === 0) {
		return { ...edit, clipRegions: clips, speedRegions, clipIdOrigins: [] };
	}

	const sortedClips = sortClipRegions(clips);
	const usedIds = new Set(sortedClips.map((clip) => clip.id));
	const mappings: ClipSpeedFoldMapping[] = [];
	const foldedClips: ClipRegion[] = [];
	const clipIdOrigins: Array<[newId: string, originId: string]> = [];
	let timelineCursor = 0;

	for (const clip of sortedClips) {
		const slices = sliceClipBySpeedRegions(clip, speedRegions);
		const pieces: ClipRegion[] = slices.map((slice, index) => {
			const id = index === 0 ? clip.id : allocateSplitClipId(clip.id, index, usedIds);
			if (index > 0) clipIdOrigins.push([id, clip.id]);
			const durationMs = Math.max(
				1,
				Math.round((slice.sourceEndMs - slice.sourceStartMs) / slice.speed),
			);
			const piece: ClipRegion = {
				...clip,
				id,
				startMs: timelineCursor,
				endMs: timelineCursor + durationMs,
				sourceStartMs: slice.sourceStartMs,
				speed: slice.speed,
			};
			timelineCursor = piece.endMs;
			return piece;
		});
		foldedClips.push(...pieces);
		mappings.push({ before: clip, pieces });
	}

	const beforeEnd = Math.max(...sortedClips.map((clip) => clip.endMs));
	const afterEnd = Math.max(0, ...foldedClips.map((clip) => clip.endMs));
	const mapTime = (timeMs: number) =>
		mapFoldedTimelineTime(timeMs, mappings, beforeEnd, afterEnd);

	return {
		clipRegions: foldedClips,
		zoomRegions: edit.zoomRegions.map((region) => {
			const startMs = mapTime(region.startMs);
			return { ...region, startMs, endMs: Math.max(startMs + 1, mapTime(region.endMs)) };
		}),
		annotationRegions: edit.annotationRegions.map((region) =>
			remapFoldedAnnotation(region, mapTime),
		),
		audioRegions: edit.audioRegions.map((region) => {
			const startMs = mapTime(region.startMs);
			return { ...region, startMs, endMs: startMs + region.endMs - region.startMs };
		}),
		speedRegions: [],
		clipIdOrigins,
	};
}
