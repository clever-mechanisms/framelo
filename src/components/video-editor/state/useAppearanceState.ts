import { type SetStateAction, useCallback, useMemo, useReducer, useState } from "react";
import type { CropRegion } from "@/lib/scene/model/framing";
import {
	SCENE_SETTINGS_GROUPS,
	type SceneSettings,
	type SceneSettingsGroup,
	type WebcamSettings,
} from "@/lib/scene/sceneSettings";
import { type SceneSettingsAction, sceneSettingsReducer } from "@/lib/scene/sceneSettingsReducer";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import {
	type EditorPreferences,
	sceneSettingsFromEditorPreferences,
} from "../presets/editorPreferences";

type SceneUpdate<T> = T | ((current: T) => T);

/** One settings group as an inspector tab takes it: its value and a patch for it. */
export type SceneGroupProp<G extends SceneSettingsGroup> = {
	value: SceneSettings[G];
	/** Merges the changed fields into the group (one undo-free reducer patch). */
	onChange: (patch: Partial<SceneSettings[G]>) => void;
};

type SceneGroupChanges = { [G in SceneSettingsGroup]: SceneGroupProp<G>["onChange"] };

/** The resolved webcam media URL, when it was resolved for the current webcam source. */
export function getResolvedWebcamVideoUrl(
	resolved: { sourcePath: string; url: string } | null,
	sourcePath: string | null | undefined,
): string | null {
	return resolved && sourcePath && resolved.sourcePath === sourcePath ? resolved.url : null;
}

/**
 * The scene settings (one reducer over `SceneSettings`), the canvas aspect ratio and the
 * editor-only appearance state next to them. `applySnapshot` replaces the scene in one step (project load, saved looks);
 * `patch` and `groupChanges` (stable, one per group, for the inspector tabs) merge fields into
 * one group, keeping the others' identity; `setCropRegion` and `setWebcam` replace their group.
 */
export function useAppearanceState(preferences: EditorPreferences) {
	const [settings, dispatch] = useReducer(
		sceneSettingsReducer,
		preferences,
		sceneSettingsFromEditorPreferences,
	);
	// The canvas shape; a project stores it next to the scene settings.
	const [aspectRatio, setAspectRatio] = useState<AspectRatio>(preferences.aspectRatio);
	const [autoApplyFreshRecordingAutoZooms, setAutoApplyFreshRecordingAutoZooms] = useState(
		preferences.autoApplyFreshRecordingAutoZooms,
	);
	// The webcam media URL with the source it was resolved for: a URL still resolving for a
	// new source never shows the previous one.
	const [resolvedWebcam, setResolvedWebcam] = useState<{
		sourcePath: string;
		url: string;
	} | null>(null);
	const resolvedWebcamVideoUrl = getResolvedWebcamVideoUrl(
		resolvedWebcam,
		settings.webcam.sourcePath,
	);
	const setResolvedWebcamVideoUrl = useCallback(
		(sourcePath: string, url: string) => setResolvedWebcam({ sourcePath, url }),
		[],
	);

	const applySnapshot = useCallback(
		(next: SceneUpdate<SceneSettings>) => dispatch({ type: "applySnapshot", settings: next }),
		[],
	);
	const patch = useCallback(
		<G extends SceneSettingsGroup>(
			group: G,
			partial:
				| Partial<SceneSettings[G]>
				| ((current: SceneSettings[G]) => Partial<SceneSettings[G]>),
		) => dispatch({ type: "patch", group, patch: partial } as SceneSettingsAction),
		[],
	);
	const groupChanges = useMemo(
		() =>
			Object.fromEntries(
				SCENE_SETTINGS_GROUPS.map((group) => [
					group,
					(partial: Partial<SceneSettings[typeof group]>) =>
						dispatch({ type: "patch", group, patch: partial } as SceneSettingsAction),
				]),
			) as SceneGroupChanges,
		[],
	);
	const setCropRegion = useCallback(
		(value: SetStateAction<CropRegion>) => dispatch({ type: "replace", group: "crop", value }),
		[],
	);
	const setWebcam = useCallback(
		(value: SetStateAction<WebcamSettings>) =>
			dispatch({ type: "replace", group: "webcam", value }),
		[],
	);

	// One object per change, so a reader of the appearance context skips unrelated edits.
	return useMemo(
		() => ({
			settings,
			aspectRatio,
			setAspectRatio,
			applySnapshot,
			patch,
			groupChanges,
			setCropRegion,
			setWebcam,
			autoApplyFreshRecordingAutoZooms,
			setAutoApplyFreshRecordingAutoZooms,
			resolvedWebcamVideoUrl,
			setResolvedWebcamVideoUrl,
		}),
		[
			settings,
			aspectRatio,
			applySnapshot,
			patch,
			groupChanges,
			setCropRegion,
			setWebcam,
			autoApplyFreshRecordingAutoZooms,
			resolvedWebcamVideoUrl,
			setResolvedWebcamVideoUrl,
		],
	);
}

/** The scene settings state as `EditorAppearanceContext` holds it (the hook's return defines it). */
export type AppearanceState = ReturnType<typeof useAppearanceState>;
