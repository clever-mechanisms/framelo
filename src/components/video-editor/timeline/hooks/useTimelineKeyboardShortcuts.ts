import { type RefObject, useEffect } from "react";
import { matchesShortcut } from "@/lib/shortcuts";
import type { TimelineSelection } from "../core/timelineSelection";
import type { TimelineShortcutBindings } from "../core/timelineTypes";
import {
	type DeleteSelectionTarget,
	resolveDeleteSelectionTarget,
} from "./utils/timelineSelectionUtils";

/** Typing in a field, or keys meant for an open dialog, menu or list, is not a shortcut. */
function isOutsideTimelineShortcuts(target: EventTarget | null) {
	if (
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		target instanceof HTMLSelectElement
	) {
		return true;
	}
	return (
		target instanceof HTMLElement &&
		(target.isContentEditable ||
			target.closest(
				'[data-recording-library], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
			) !== null)
	);
}

/** Delete or Backspace without modifiers, or the configured delete shortcut. */
function isDeleteSelectionKey(
	e: KeyboardEvent,
	binding: TimelineShortcutBindings["deleteSelected"],
) {
	const plainDelete =
		(e.key === "Delete" || e.key === "Backspace") &&
		!e.ctrlKey &&
		!e.metaKey &&
		!e.altKey &&
		!e.shiftKey;
	return plainDelete || matchesShortcut(e, binding);
}

/**
 * Focus follows the selection. Left on the block that was clicked, focus would ring that block
 * while the inspector shows the annotation.
 */
function focusAnnotationBlock(eventTarget: EventTarget | null, annotationId: string) {
	if (!(eventTarget instanceof HTMLElement) || !eventTarget.closest("[data-timeline-item]")) {
		return;
	}
	document
		.querySelector<HTMLElement>(
			`[data-variant="annotation"][data-timeline-item-id="${CSS.escape(annotationId)}"]`,
		)
		?.focus({ preventScroll: true });
}

interface UseTimelineKeyboardShortcutsParams {
	keyShortcuts: TimelineShortcutBindings;
	isTimelineFocusedRef: RefObject<boolean | null>;
	hasAnyZoomBlocks: boolean;
	activateSelectAllZooms: () => void;
	annotationCount: number;
	selectedKeyframeId: string | null;
	selection: TimelineSelection;
	selectAllBlocksActive: boolean;
	addKeyframe: () => void;
	handleAddZoom: () => void;
	handleSplitClip: () => void;
	handleAddAnnotation: () => void;
	deleteSelectedKeyframe: () => void;
	deleteSelectedZoom: () => void;
	deleteSelectedClip: () => void;
	deleteSelectedAnnotation: () => void;
	deleteSelectedAudio: () => void;
	deleteSelectedCaption: () => void;
	/** Returns the id of the annotation it selected, or null when none is under the playhead. */
	cycleAnnotationsAtCurrentTime: (backward?: boolean) => string | null;
}

export function useTimelineKeyboardShortcuts({
	keyShortcuts,
	isTimelineFocusedRef,
	hasAnyZoomBlocks,
	activateSelectAllZooms,
	annotationCount,
	selectedKeyframeId,
	selection,
	selectAllBlocksActive,
	addKeyframe,
	handleAddZoom,
	handleSplitClip,
	handleAddAnnotation,
	deleteSelectedKeyframe,
	deleteSelectedZoom,
	deleteSelectedClip,
	deleteSelectedAnnotation,
	deleteSelectedAudio,
	deleteSelectedCaption,
	cycleAnnotationsAtCurrentTime,
}: UseTimelineKeyboardShortcutsParams) {
	useEffect(() => {
		const deleteByTarget: Record<Exclude<DeleteSelectionTarget, "none">, () => void> = {
			keyframe: deleteSelectedKeyframe,
			zoom: deleteSelectedZoom,
			clip: deleteSelectedClip,
			annotation: deleteSelectedAnnotation,
			audio: deleteSelectedAudio,
			caption: deleteSelectedCaption,
		};
		const deleteSelection = (e: KeyboardEvent) => {
			const target = resolveDeleteSelectionTarget({
				selectAllBlocksActive,
				selectedKeyframeId,
				selection,
			});
			if (target === "none") return;
			e.preventDefault();
			deleteByTarget[target]();
		};
		const selectAllZooms = (e: KeyboardEvent) => {
			if (!hasAnyZoomBlocks) return;
			e.preventDefault();
			activateSelectAllZooms();
		};
		const addShortcuts = [
			[keyShortcuts.addKeyframe, addKeyframe],
			[keyShortcuts.addZoom, handleAddZoom],
			[keyShortcuts.splitClip, handleSplitClip],
			[keyShortcuts.addAnnotation, handleAddAnnotation],
		] as const;
		const cycleAnnotations = (e: KeyboardEvent) => {
			const nextId = cycleAnnotationsAtCurrentTime(e.shiftKey);
			if (!nextId) return;
			e.preventDefault();
			focusAnnotationBlock(e.target, nextId);
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented || e.isComposing) return;
			if (isOutsideTimelineShortcuts(e.target)) return;

			// Selection survives inspector focus; deletion follows the selected block.
			if (isDeleteSelectionKey(e, keyShortcuts.deleteSelected)) {
				deleteSelection(e);
				return;
			}

			if (!isTimelineFocusedRef.current) {
				return;
			}

			if (matchesShortcut(e, { key: "a", ctrl: true })) {
				selectAllZooms(e);
				return;
			}

			for (const [binding, action] of addShortcuts) {
				if (matchesShortcut(e, binding)) action();
			}

			if (e.key === "Tab" && annotationCount > 0) cycleAnnotations(e);
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [
		activateSelectAllZooms,
		addKeyframe,
		annotationCount,
		cycleAnnotationsAtCurrentTime,
		deleteSelectedAnnotation,
		deleteSelectedAudio,
		deleteSelectedCaption,
		deleteSelectedClip,
		deleteSelectedKeyframe,
		deleteSelectedZoom,
		handleAddAnnotation,
		handleAddZoom,
		handleSplitClip,
		hasAnyZoomBlocks,
		isTimelineFocusedRef,
		keyShortcuts,
		selectAllBlocksActive,
		selectedKeyframeId,
		selection,
	]);
}
