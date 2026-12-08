import { useCallback, useEffect } from "react";
import { toast } from "@/components/ui/toast";
import type { Translator } from "@/contexts/I18nContext";
import {
	loadNewRecordingLookSnapshot,
	reconcileDefaultLookId,
	saveDefaultLookId,
	useDefaultLookId,
} from "./defaultLook";
import {
	type EditorPreset,
	type EditorPresetSnapshot,
	loadEditorPresets,
} from "./editorPreferences";

type Input = {
	t: Translator;
	editorPresets: EditorPreset[];
	applySnapshot: (snapshot: EditorPresetSnapshot) => void;
};

/** The default look for new recordings: which saved look it is, and applying it to a new recording. */
export function useDefaultLook({ t, editorPresets, applySnapshot }: Input) {
	const defaultLookId = useDefaultLookId();

	// A deleted default look stops being the default (no stale id that a later look could reuse).
	useEffect(() => {
		const reconciled = reconcileDefaultLookId(defaultLookId, editorPresets);
		if (reconciled !== defaultLookId) saveDefaultLookId(reconciled);
	}, [defaultLookId, editorPresets]);

	const handleSetDefaultLook = useCallback(
		(lookId: string | null) => {
			if (saveDefaultLookId(lookId)) return;
			toast.error(
				t(
					"editor.presets.errors.defaultFailed",
					"Could not save the look for new recordings. Check your browser storage settings and try again.",
				),
			);
		},
		[t],
	);

	/**
	 * Applies the default look, if any, to a recording that just opened. Reads storage, so it is
	 * safe to call from launch-time hydration that closes over the first render.
	 */
	const applyDefaultLookForNewRecording = useCallback(() => {
		const snapshot = loadNewRecordingLookSnapshot(loadEditorPresets());
		if (!snapshot) return false;
		applySnapshot(snapshot);
		return true;
	}, [applySnapshot]);

	return { defaultLookId, handleSetDefaultLook, applyDefaultLookForNewRecording };
}
