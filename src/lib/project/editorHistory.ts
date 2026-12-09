import { areDeepEqual } from "@/lib/deepEqual";
import type { EditTimeline } from "@/lib/scene/editTimeline";

/** The part of the timeline an undo step restores, with the selection at that point. */
export type EditorHistorySnapshot = Pick<
	EditTimeline,
	| "zoomRegions"
	| "clipRegions"
	| "speedRegions"
	| "annotationRegions"
	| "audioRegions"
	| "autoCaptions"
> & {
	selectedZoomId: string | null;
	selectedClipId: string | null;
	selectedAnnotationId: string | null;
	selectedAudioId: string | null;
};

export type EditorHistoryStack = {
	past: EditorHistorySnapshot[];
	current: EditorHistorySnapshot | null;
	future: EditorHistorySnapshot[];
};

export type EditorHistoryRecordResult = "initialized" | "applied" | "recorded" | "unchanged";

const MAX_EDITOR_HISTORY_ENTRIES = 100;

export function createEditorHistoryStack(): EditorHistoryStack {
	return {
		past: [],
		current: null,
		future: [],
	};
}

export function resetEditorHistoryStack(stack: EditorHistoryStack): void {
	stack.past = [];
	stack.current = null;
	stack.future = [];
}

export function cloneEditorHistorySnapshot(snapshot: EditorHistorySnapshot): EditorHistorySnapshot {
	return globalThis.structuredClone(snapshot);
}

export function areEditorHistorySnapshotsEqual(
	left: EditorHistorySnapshot,
	right: EditorHistorySnapshot,
): boolean {
	return areDeepEqual(left, right);
}

export function recordEditorHistorySnapshot(
	stack: EditorHistoryStack,
	snapshot: EditorHistorySnapshot,
	options: {
		applyingHistory?: boolean;
		coalesce?: boolean;
		maxEntries?: number;
	} = {},
): EditorHistoryRecordResult {
	const clonedSnapshot = cloneEditorHistorySnapshot(snapshot);

	if (!stack.current) {
		stack.current = clonedSnapshot;
		return "initialized";
	}

	if (options.applyingHistory) {
		stack.current = clonedSnapshot;
		return "applied";
	}

	if (areEditorHistorySnapshotsEqual(stack.current, snapshot)) {
		return "unchanged";
	}

	if (options.coalesce && stack.past.length > 0) {
		stack.current = clonedSnapshot;
		stack.future = [];
		return "recorded";
	}

	stack.past.push(cloneEditorHistorySnapshot(stack.current));
	const maxEntries = options.maxEntries ?? MAX_EDITOR_HISTORY_ENTRIES;
	if (stack.past.length > maxEntries) {
		stack.past.shift();
	}

	stack.current = clonedSnapshot;
	stack.future = [];
	return "recorded";
}

export function undoEditorHistoryStack(
	stack: EditorHistoryStack,
	fallbackCurrent: EditorHistorySnapshot,
): EditorHistorySnapshot | null {
	if (stack.past.length === 0) {
		return null;
	}

	const current = stack.current ?? cloneEditorHistorySnapshot(fallbackCurrent);
	const previous = stack.past.pop();
	if (!previous) {
		return null;
	}

	stack.future.push(cloneEditorHistorySnapshot(current));
	stack.current = cloneEditorHistorySnapshot(previous);
	return cloneEditorHistorySnapshot(previous);
}

export function redoEditorHistoryStack(
	stack: EditorHistoryStack,
	fallbackCurrent: EditorHistorySnapshot,
): EditorHistorySnapshot | null {
	if (stack.future.length === 0) {
		return null;
	}

	const current = stack.current ?? cloneEditorHistorySnapshot(fallbackCurrent);
	const next = stack.future.pop();
	if (!next) {
		return null;
	}

	stack.past.push(cloneEditorHistorySnapshot(current));
	stack.current = cloneEditorHistorySnapshot(next);
	return cloneEditorHistorySnapshot(next);
}
