import { useMemo } from "react";
import type { EditorPreferences } from "../presets/editorPreferences";
import { useEditorRefs, useEditorSession, useEditorTimeline } from "../state/editorStore";
import { type InspectorItem, resolveInspectorItem } from "./inspectorItem";

/*
 * How the inspector's tabs and item panels read the editor store. Each reads the contexts it
 * shows (`useEditorAppearance`, `useEditorTimeline`, `useEditorSession`) and takes its commands
 * from the controller hooks (`useEditingController()`, ...); nothing is flattened into props.
 */

/**
 * What a tab's Reset returns to: the editor preferences as they were when this editing session
 * started. Tabs remount on every rail click while the editor keeps saving the current values as
 * preferences, so the snapshot comes from the session, never from a read when a tab mounts.
 */
export function useResetDefaults(): EditorPreferences {
	return useEditorRefs().initialPreferences;
}

/** The selected timeline item the inspector shows, or null for the active tab. */
export function useInspectorItem(): InspectorItem | null {
	const { selection, edit } = useEditorTimeline();
	const { activeEffectSection } = useEditorSession();
	return useMemo(
		() => resolveInspectorItem(selection, edit, activeEffectSection),
		[selection, edit, activeEffectSection],
	);
}

/** An async editor command as a click handler; a failure is logged, as an unhandled one was. */
export function runFromClick(command: () => Promise<void>): () => void {
	return () => {
		command().catch((error: unknown) => {
			console.error("Editor command failed:", error);
		});
	};
}
