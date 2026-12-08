import type { CaptionCue } from "@/lib/scene/model/captions";
import {
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
	sortClipRegions,
} from "@/lib/scene/model/clips";

export function captionSpanToSource(clip: ClipRegion, span: { start: number; end: number }) {
	const sourceTime = (time: number) =>
		Math.round(
			getClipSourceStartMs(clip) +
				(Math.max(clip.startMs, Math.min(clip.endMs, time)) - clip.startMs) * clip.speed,
		);
	return { startMs: sourceTime(span.start), endMs: sourceTime(span.end) };
}

export function projectCaptionCues(cues: CaptionCue[], clips: ClipRegion[]) {
	return sortClipRegions(clips).flatMap((clip) => {
		const sourceStart = getClipSourceStartMs(clip);
		const sourceEnd = getClipSourceEndMs(clip);
		return cues.flatMap((cue) => {
			const start = Math.max(cue.startMs, sourceStart);
			const end = Math.min(cue.endMs, sourceEnd);
			if (start >= end) return [];
			return [
				{
					...cue,
					id: JSON.stringify([cue.id, clip.id]),
					sourceCueId: cue.id,
					sourceCue: cue,
					clip,
					startMs: clip.startMs + (start - sourceStart) / clip.speed,
					endMs: clip.startMs + (end - sourceStart) / clip.speed,
				},
			];
		});
	});
}

export function retimeCaptionFragment(
	fragment: ReturnType<typeof projectCaptionCues>[number],
	span: { start: number; end: number },
) {
	const mapped = captionSpanToSource(fragment.clip, span);
	// An unchanged clipped edge must not truncate the rest of the source cue.
	return {
		startMs: span.start === fragment.startMs ? fragment.sourceCue.startMs : mapped.startMs,
		endMs: span.end === fragment.endMs ? fragment.sourceCue.endMs : mapped.endMs,
	};
}

/**
 * The timeline fragment to highlight for the selected source cue: the one under the playhead
 * when the cue is split across clips, else its first fragment.
 */
export function resolveSelectedCaptionFragmentId(
	fragments: ReturnType<typeof projectCaptionCues>,
	selectedSourceCueId: string | null,
	playheadMs: number,
): string | null {
	if (selectedSourceCueId === null) return null;
	return (
		fragments.find(
			(cue) =>
				cue.sourceCueId === selectedSourceCueId &&
				playheadMs >= cue.startMs &&
				playheadMs < cue.endMs,
		)?.id ??
		fragments.find((cue) => cue.sourceCueId === selectedSourceCueId)?.id ??
		null
	);
}
