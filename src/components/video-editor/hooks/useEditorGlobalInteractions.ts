import { type RefObject, useEffect, useRef } from "react";
import type { useShortcuts } from "@/contexts/ShortcutsContext";
import { matchesShortcut } from "@/lib/shortcuts";
import type { TimelineState } from "../state/useTimelineState";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

type Input = {
	timeline: TimelineState;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	shortcuts: ReturnType<typeof useShortcuts>["shortcuts"];
	handleUndo: () => void;
	handleRedo: () => void;
	startPlayback: () => void;
};

/** Text fields keep their own keys (typing, their own undo). */
function isEditableTarget(target: HTMLElement | null): boolean {
	return (
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		target instanceof HTMLSelectElement ||
		target?.isContentEditable === true
	);
}

/** ⌘Z (undo) or ⇧⌘Z (redo). */
function isUndoShortcut(event: KeyboardEvent): boolean {
	return event.metaKey && !event.altKey && event.key.toLowerCase() === "z";
}

export function useEditorGlobalInteractions({
	timeline,
	videoPlaybackRef,
	shortcuts,
	handleUndo,
	handleRedo,
	startPlayback,
}: Input) {
	const heldPlaybackKey = useRef<string | null>(null);

	useEffect(() => {
		const consumePlaybackKey = (event: KeyboardEvent) => {
			event.preventDefault();
			// React Aria buttons also handle Space. Own both halves of this shortcut
			// so their press handler cannot toggle playback a second time.
			event.stopImmediatePropagation();
		};
		const keyIdentity = (event: KeyboardEvent) => event.code || event.key.toLowerCase();
		const handleKeyUp = (event: KeyboardEvent) => {
			if (heldPlaybackKey.current !== keyIdentity(event)) return;
			heldPlaybackKey.current = null;
			consumePlaybackKey(event);
		};
		const releasePlaybackKey = () => {
			heldPlaybackKey.current = null;
		};
		const undoOrRedo = (event: KeyboardEvent) => {
			event.preventDefault();
			if (event.shiftKey) handleRedo();
			else handleUndo();
		};
		const togglePlayback = () => {
			const playback = videoPlaybackRef.current;
			if (!playback?.video) return;
			if (playback.isPlaying) playback.pause();
			else startPlayback();
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (heldPlaybackKey.current === keyIdentity(event)) {
				consumePlaybackKey(event);
				return;
			}
			if (event.defaultPrevented || event.isComposing) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest?.("[data-recording-library]")) return;
			const editable = isEditableTarget(target);

			if (isUndoShortcut(event)) {
				if (!editable) undoOrRedo(event);
				return;
			}
			if (!matchesShortcut(event, shortcuts.playPause) || editable) return;
			consumePlaybackKey(event);
			if (event.repeat) return;
			heldPlaybackKey.current = keyIdentity(event);
			togglePlayback();
		};
		window.addEventListener("keydown", handleKeyDown, { capture: true });
		window.addEventListener("keyup", handleKeyUp, { capture: true });
		window.addEventListener("blur", releasePlaybackKey);
		return () => {
			window.removeEventListener("keydown", handleKeyDown, { capture: true });
			window.removeEventListener("keyup", handleKeyUp, { capture: true });
			window.removeEventListener("blur", releasePlaybackKey);
		};
	}, [shortcuts, handleUndo, handleRedo, startPlayback, videoPlaybackRef]);

	const { selection, clearSelection } = timeline;
	const { zoomRegions, annotationRegions, audioRegions, autoCaptions } = timeline.edit;
	// A selected block that is not in the timeline anymore (deleted, undone) is deselected.
	// Clips are kept, as they always have been.
	useEffect(() => {
		if (!selection || selection.kind === "clip") return;
		const items = {
			zoom: zoomRegions,
			annotation: annotationRegions,
			audio: audioRegions,
			caption: autoCaptions,
		}[selection.kind];
		if (!items.some(({ id }) => id === selection.id)) clearSelection();
	}, [selection, zoomRegions, annotationRegions, audioRegions, autoCaptions, clearSelection]);
}
