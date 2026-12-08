import { type Dispatch, useCallback, useMemo, useReducer, useState } from "react";
import { type EditTimelineKind, EMPTY_EDIT_TIMELINE_STATE } from "@/lib/scene/editTimeline";
import {
	type ClipSplit,
	type EditTimelineAction,
	type EditTimelineSnapshot,
	type EditTimelineUpdate,
	editTimelineReducer,
} from "@/lib/scene/editTimelineReducer";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import {
	type SelectTimelineItem,
	selectedIdOf,
	selectTimelineItem,
	type TimelineSelection,
} from "../timeline/core/timelineSelection";

/** Replaces one kind of the edit (one reducer `update`). Stable. */
export type UpdateEditTimeline = <K extends EditTimelineKind>(
	kind: K,
	value: EditTimelineUpdate<K>,
) => void;

/** Replaces the kinds a snapshot names in one step (one reducer `applySnapshot`). Stable. */
type ApplyEditTimelineSnapshot = (snapshot: EditTimelineSnapshot) => void;

/** The reducer's actions as stable commands, one dispatch each (see `editTimelineReducer`). */
function timelineCommands(dispatch: Dispatch<EditTimelineAction>) {
	const update: UpdateEditTimeline = (kind, value) =>
		dispatch({ type: "update", kind, value } as EditTimelineAction);
	const applySnapshot: ApplyEditTimelineSnapshot = (snapshot) =>
		dispatch({ type: "applySnapshot", snapshot });
	return {
		update,
		applySnapshot,
		/** Replaces the kinds the snapshot names and says whether its clips fit the source yet. */
		startEdit: (snapshot: EditTimelineSnapshot, clipsSetUp: boolean) =>
			dispatch({ type: "startEdit", snapshot, clipsSetUp }),
		/** New clips, with the zoom, annotation and audio regions following them. */
		resequenceClips: (clips: ClipRegion[]) => dispatch({ type: "resequenceClips", clips }),
		splitClip: (split: ClipSplit) => dispatch({ type: "splitClip", split }),
		/** The source length (ms; 0 while unknown) the clips are laid over. */
		initFromSource: (durationMs: number) => dispatch({ type: "initFromSource", durationMs }),
	};
}

/**
 * The timeline: the edit (`EditTimeline`) and how its clips sit over the source (one reducer),
 * the selection, the recording's cursor telemetry and the source-audio bookkeeping next to it.
 */
export function useTimelineState() {
	const [{ edit, source }, dispatch] = useReducer(editTimelineReducer, EMPTY_EDIT_TIMELINE_STATE);
	const commands = useMemo(() => timelineCommands(dispatch), []);
	// The recording's cursor samples as loaded (a project does not store them).
	const [cursorTelemetry, setCursorTelemetry] = useState<CursorTelemetryPoint[]>([]);
	const [cursorTelemetrySourcePath, setCursorTelemetrySourcePath] = useState<string | null>(null);
	const [selection, setSelection] = useState<TimelineSelection>(null);
	const select = useCallback<SelectTimelineItem>(
		(kind, id) => setSelection((current) => selectTimelineItem(current, kind, id)),
		[],
	);
	const clearSelection = useCallback(() => setSelection(null), []);
	const [sourceAudioFallbackRefreshKey, setSourceAudioFallbackRefreshKey] = useState(0);
	const [hasClipSourceAudio, setHasClipSourceAudio] = useState(false);

	// One object per change, so a reader of the timeline context skips unrelated edits.
	return useMemo(
		() => ({
			edit,
			source,
			...commands,
			cursorTelemetry,
			setCursorTelemetry,
			cursorTelemetrySourcePath,
			setCursorTelemetrySourcePath,
			selection,
			setSelection,
			select,
			clearSelection,
			/** Derived from `selection`; the export runner reads it. */
			selectedClipId: selectedIdOf(selection, "clip"),
			sourceAudioFallbackRefreshKey,
			setSourceAudioFallbackRefreshKey,
			hasClipSourceAudio,
			setHasClipSourceAudio,
		}),
		[
			edit,
			source,
			commands,
			cursorTelemetry,
			cursorTelemetrySourcePath,
			selection,
			select,
			clearSelection,
			sourceAudioFallbackRefreshKey,
			hasClipSourceAudio,
		],
	);
}

/** The timeline state as `EditorTimelineContext` holds it (the hook's return is its definition). */
export type TimelineState = ReturnType<typeof useTimelineState>;
