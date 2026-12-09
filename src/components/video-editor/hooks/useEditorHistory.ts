import { useCallback, useEffect, useMemo, useState } from "react";
import {
	type EditorHistorySnapshot,
	recordEditorHistorySnapshot,
	redoEditorHistoryStack,
	undoEditorHistoryStack,
} from "@/lib/project/editorHistory";
import { useEditorRefs, useEditorTimeline } from "../state/editorStore";
import {
	selectedIdOf,
	selectTimelineItem,
	type TimelineSelection,
} from "../timeline/core/timelineSelection";
import { cloneStructured } from "../videoEditorUtils";

/** The kinds whose selection is part of an undo step; a caption selection is not. */
const HISTORY_SELECTION_KINDS = [
	["zoom", "selectedZoomId"],
	["clip", "selectedClipId"],
	["annotation", "selectedAnnotationId"],
	["audio", "selectedAudioId"],
] as const;

/** The selection a history step restores; with none in it, a caption selection stays. */
function selectionFromSnapshot(
	snapshot: EditorHistorySnapshot,
	current: TimelineSelection,
): TimelineSelection {
	for (const [kind, field] of HISTORY_SELECTION_KINDS) {
		const id = snapshot[field];
		if (id) return selectTimelineItem(current, kind, id);
	}
	return current?.kind === "caption" ? current : null;
}

/**
 * Undo and redo over the timeline edit and its selection. The stack is the store's
 * (`EditorRefs.history`): opening a source resets it, and the buttons follow.
 */
export function useEditorHistory() {
	const { ids, history } = useEditorRefs();
	const {
		edit,
		selection,
		applySnapshot: applyTimelineSnapshot,
		setSelection,
	} = useEditorTimeline();
	const {
		zoomRegions,
		clipRegions,
		speedRegions,
		annotationRegions,
		audioRegions,
		autoCaptions,
	} = edit;
	const selectedZoomId = selectedIdOf(selection, "zoom");
	const selectedClipId = selectedIdOf(selection, "clip");
	const selectedAnnotationId = selectedIdOf(selection, "annotation");
	const selectedAudioId = selectedIdOf(selection, "audio");
	const [historyFlags, setHistoryFlags] = useState({ canUndo: false, canRedo: false });
	const syncButtons = useCallback(() => {
		const next = {
			canUndo: history.stack.past.length > 0,
			canRedo: history.stack.future.length > 0,
		};
		setHistoryFlags((current) =>
			current.canUndo === next.canUndo && current.canRedo === next.canRedo ? current : next,
		);
	}, [history]);
	useEffect(() => history.onReset(syncButtons), [history, syncButtons]);
	const buildSnapshot = useCallback(
		(): EditorHistorySnapshot => ({
			zoomRegions,
			clipRegions,
			speedRegions,
			annotationRegions,
			audioRegions,
			autoCaptions,
			selectedZoomId,
			selectedClipId,
			selectedAnnotationId,
			selectedAudioId,
		}),
		[
			zoomRegions,
			clipRegions,
			speedRegions,
			annotationRegions,
			audioRegions,
			autoCaptions,
			selectedZoomId,
			selectedClipId,
			selectedAnnotationId,
			selectedAudioId,
		],
	);
	const applySnapshot = useCallback(
		(snapshot: EditorHistorySnapshot) => {
			history.applying = true;
			const cloned = cloneStructured(snapshot);
			applyTimelineSnapshot({
				zoomRegions: cloned.zoomRegions,
				clipRegions: cloned.clipRegions,
				speedRegions: cloned.speedRegions,
				annotationRegions: cloned.annotationRegions,
				audioRegions: cloned.audioRegions,
				autoCaptions: cloned.autoCaptions,
			});
			setSelection((current) => selectionFromSnapshot(cloned, current));
			ids.syncFrom(cloned);
		},
		[history, applyTimelineSnapshot, setSelection, ids],
	);
	const handleUndo = useCallback(() => {
		const previous = undoEditorHistoryStack(history.stack, buildSnapshot());
		if (previous) {
			applySnapshot(previous);
			syncButtons();
		}
	}, [history, applySnapshot, buildSnapshot, syncButtons]);
	const handleRedo = useCallback(() => {
		const next = redoEditorHistoryStack(history.stack, buildSnapshot());
		if (next) {
			applySnapshot(next);
			syncButtons();
		}
	}, [history, applySnapshot, buildSnapshot, syncButtons]);

	useEffect(() => {
		const result = recordEditorHistorySnapshot(history.stack, buildSnapshot(), {
			applyingHistory: history.applying,
			coalesce: history.shouldCoalesce(),
		});
		if (result === "applied") history.applying = false;
		if (result === "recorded") history.markRecorded();
		if (result !== "unchanged") syncButtons();
	}, [history, buildSnapshot, syncButtons]);

	const { canUndo, canRedo } = historyFlags;
	return useMemo(
		() => ({ canUndo, canRedo, handleUndo, handleRedo }),
		[canUndo, canRedo, handleUndo, handleRedo],
	);
}
