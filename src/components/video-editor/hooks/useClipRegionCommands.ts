import { useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import type { TimelineState } from "@/components/video-editor/state/useTimelineState";
import type { Translator } from "@/contexts/I18nContext";
import type { EditorIds } from "@/lib/scene/editorIds";
import { packClipSequence, reorderClipSequence } from "@/lib/scene/model/clipSequence";
import { changeClipSpan } from "@/lib/scene/model/clipSpanChange";
import { type ClipRegion, getClipSourceStartMs } from "@/lib/scene/model/clips";
import { planClipSplit } from "../clips/clipSplit";
import type { ClipSequenceSpan } from "../timeline/core/timelineTypes";
import { supportsPreviewPlaybackRate } from "../videoPlayback/playbackRate";

interface UseClipRegionCommandsParams {
	timeline: Pick<TimelineState, "update" | "resequenceClips" | "splitClip" | "select">;
	sourceDurationMs: number;
	clipRegions: ClipRegion[];
	selectedClipId: string | null;
	ids: EditorIds;
	t: Translator;
}

export function useClipRegionCommands({
	timeline: { update, resequenceClips, splitClip, select },
	sourceDurationMs,
	clipRegions,
	selectedClipId,
	ids,
	t,
}: UseClipRegionCommandsParams) {
	const applySequence = useCallback(
		(edited: ClipRegion[]) => resequenceClips(packClipSequence(edited)),
		[resequenceClips],
	);

	const handleSelectClip = useCallback(
		(id: string | null) => {
			// A clip opens inside the active tab, so the tab itself does not change.
			select("clip", id);
		},
		[select],
	);

	const handleClipSplit = useCallback(
		(splitMs: number) => {
			const plan = planClipSplit({
				clipRegions,
				splitMs,
				createId: () => ids.next("clip"),
			});
			if (!plan) return;
			splitClip(plan);
			handleSelectClip(plan.left.id);
		},
		[clipRegions, ids, splitClip, handleSelectClip],
	);

	const handleClipSpanChange = useCallback(
		(id: string, span: ClipSequenceSpan) => {
			const oldClip = clipRegions.find((clip) => clip.id === id);
			const newStart = Math.round(span.start);
			const newEnd = Math.round(span.end);

			if (!oldClip) return;
			if (span.sequenceIndex !== undefined) {
				applySequence(reorderClipSequence(clipRegions, id, span.sequenceIndex));
				return;
			}
			applySequence(
				clipRegions.map((clip) =>
					clip.id === id
						? changeClipSpan(clip, newStart, newEnd, sourceDurationMs)
						: clip,
				),
			);
		},
		[clipRegions, applySequence, sourceDurationMs],
	);

	const handleClipSpeedChange = useCallback(
		(speed: number) => {
			if (!selectedClipId || !Number.isFinite(speed) || speed <= 0) return;
			if (!supportsPreviewPlaybackRate(speed)) {
				toast.error(
					t(
						"editor.timeline.unsupportedSpeed",
						"This speed is not supported for preview on this device.",
					),
				);
				return;
			}

			applySequence(
				clipRegions.map((clip) =>
					clip.id === selectedClipId
						? {
								...clip,
								sourceStartMs: getClipSourceStartMs(clip),
								speed,
								endMs:
									clip.startMs +
									Math.max(
										1,
										Math.round(
											((clip.endMs - clip.startMs) * clip.speed) / speed,
										),
									),
							}
						: clip,
				),
			);
		},
		[clipRegions, selectedClipId, applySequence, t],
	);

	const handleClipMutedChange = useCallback(
		(muted: boolean) => {
			if (!selectedClipId) return;
			update("clipRegions", (current) =>
				current.map((clip) => (clip.id === selectedClipId ? { ...clip, muted } : clip)),
			);
		},
		[selectedClipId, update],
	);

	const handleClipDelete = useCallback(
		(id: string) => {
			applySequence(clipRegions.filter((clip) => clip.id !== id));
			if (selectedClipId === id) select("clip", null);
		},
		[clipRegions, selectedClipId, applySequence, select],
	);

	return useMemo(
		() => ({
			handleSelectClip,
			handleClipSplit,
			handleClipSpanChange,
			handleClipSpeedChange,
			handleClipMutedChange,
			handleClipDelete,
		}),
		[
			handleSelectClip,
			handleClipSplit,
			handleClipSpanChange,
			handleClipSpeedChange,
			handleClipMutedChange,
			handleClipDelete,
		],
	);
}
