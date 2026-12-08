export interface ClipTimingRange {
	/** Where the clip sits on the timeline. */
	startMs: number;
	/** Where the clip ends on the timeline (`startMs` + source duration / speed). */
	endMs: number;
	/**
	 * Where the clip reads from in the recording. Defaults to `startMs`, which is
	 * only the same thing while everything before it plays at 1x — splitting or
	 * left-trimming a sped-up clip moves the source in without moving the clip.
	 */
	sourceStartMs?: number;
	speed: number;
}

export function getClipSourceStartMs(clip: ClipTimingRange): number {
	return Number.isFinite(clip.sourceStartMs) ? (clip.sourceStartMs as number) : clip.startMs;
}

export function getClipSourceEndMs(clip: ClipTimingRange): number {
	const displayDurationMs = Math.max(0, clip.endMs - clip.startMs);
	const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
	return Math.round(getClipSourceStartMs(clip) + displayDurationMs * speed);
}

export function sortClipRegions<T extends Pick<ClipTimingRange, "startMs">>(
	clips: readonly T[],
): T[] {
	return [...clips].sort((left, right) => left.startMs - right.startMs);
}
