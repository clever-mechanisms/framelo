import { useMemo } from "react";
import type { EditTimeline } from "@/lib/scene/editTimeline";
import { inheritClipAudioSettings } from "@/lib/scene/editTimelineReducer";
import type { TranscriptEditState } from "../edits/transcriptEdits";
import type { TimelineState } from "../state/useTimelineState";
import { dropTimelineSelection } from "../timeline/core/timelineSelection";

export type ClipCutTargets = Pick<TimelineState, "applySnapshot" | "setSelection">;

/** What a cut commits through, as one stable object. */
export function useClipCutTargets(timeline: TimelineState): ClipCutTargets {
	const { applySnapshot, setSelection } = timeline;
	return useMemo(() => ({ applySnapshot, setSelection }), [applySnapshot, setSelection]);
}

/** The kinds a cut changes: the captions, and the clips with everything anchored to them. */
function clipCutSnapshot(
	current: EditTimeline,
	previous: Pick<TranscriptEditState, "clipRegions" | "autoCaptions">,
	state: TranscriptEditState,
	origins: [string, string][],
): Partial<EditTimeline> {
	const snapshot: Partial<EditTimeline> = {};
	if (state.autoCaptions !== previous.autoCaptions) snapshot.autoCaptions = state.autoCaptions;
	if (state.clipRegions === previous.clipRegions) return snapshot;
	snapshot.clipRegions = state.clipRegions;
	snapshot.zoomRegions = state.zoomRegions;
	snapshot.annotationRegions = state.annotationRegions;
	snapshot.audioRegions = state.audioRegions;
	if (origins.length > 0) {
		snapshot.sourceAudioTrackSettingsByClip = inheritClipAudioSettings(
			current.sourceAudioTrackSettingsByClip,
			origins,
		);
	}
	return snapshot;
}

/**
 * Commit a cut made by `cutSourceRanges` (and any caption change with it): one timeline
 * snapshot, so the edit is a single undo step.
 */
export function commitClipCut(
	targets: ClipCutTargets,
	previous: Pick<TranscriptEditState, "clipRegions" | "autoCaptions">,
	state: TranscriptEditState,
	change: { clipOrigins: Record<string, string>; removedCueIds: string[] },
) {
	const origins = Object.entries(change.clipOrigins);
	targets.applySnapshot((current) => clipCutSnapshot(current, previous, state, origins));
	if (state.clipRegions !== previous.clipRegions) {
		targets.setSelection((current) =>
			dropTimelineSelection(
				current,
				"clip",
				(id) => !state.clipRegions.some((clip) => clip.id === id),
			),
		);
	}
	if (change.removedCueIds.length > 0) {
		targets.setSelection((current) =>
			dropTimelineSelection(current, "caption", (id) => change.removedCueIds.includes(id)),
		);
	}
}
