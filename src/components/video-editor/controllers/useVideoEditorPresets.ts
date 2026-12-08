import { useCallback, useMemo, useState } from "react";
import { useI18n } from "@/contexts/I18nContext";
import {
	applyBuiltInLook,
	BUILT_IN_LOOKS,
	type BuiltInLookId,
	findMatchingBuiltInLook,
} from "../presets/builtInLooks";
import {
	applyEditorPresetSnapshot,
	createEditorPresetSnapshot,
	type EditorPresetSnapshot,
	loadEditorPresets,
} from "../presets/editorPreferences";
import { useDefaultLook } from "../presets/useDefaultLook";
import { useEditorPresets } from "../presets/useEditorPresets";
import { useEditorAppearance, useEditorTimeline } from "../state/editorStore";

/** Saved looks, built-in looks and the default look, over the editor store. */
export function useVideoEditorPresets() {
	const { t } = useI18n();
	const appearance = useEditorAppearance();
	const timeline = useEditorTimeline();
	const [editorPresets, setEditorPresets] = useState(() => loadEditorPresets());
	const [activeEditorPresetId, setActiveEditorPresetId] = useState<string | null>(null);
	const [presetPopoverOpen, setPresetPopoverOpen] = useState(false);
	const [presetNameDraft, setPresetNameDraft] = useState("");

	const { settings, aspectRatio, setAspectRatio, applySnapshot: applySceneSnapshot } = appearance;
	const { update } = timeline;
	const currentSnapshot = useMemo<EditorPresetSnapshot>(
		() => createEditorPresetSnapshot(settings, aspectRatio, timeline.edit.autoCaptionSettings),
		[settings, timeline.edit.autoCaptionSettings, aspectRatio],
	);

	const applySnapshot = useCallback(
		(snapshot: EditorPresetSnapshot) => {
			applySceneSnapshot((current) => applyEditorPresetSnapshot(current, snapshot));
			setAspectRatio(snapshot.aspectRatio);
			update("autoCaptionSettings", { ...snapshot.autoCaptionSettings });
		},
		[applySceneSnapshot, update, setAspectRatio],
	);

	const actions = useEditorPresets({
		t,
		currentSnapshot,
		applySnapshot,
		editorPresets,
		setEditorPresets,
		activePresetId: activeEditorPresetId,
		setActivePresetId: setActiveEditorPresetId,
		presetPopoverOpen,
		presetNameDraft,
		setPresetNameDraft,
	});
	const defaultLook = useDefaultLook({ t, editorPresets, applySnapshot });
	const { frame, cursor, camera } = settings;
	const activeBuiltInLookId = useMemo(
		() =>
			findMatchingBuiltInLook({
				wallpaper: frame.wallpaper,
				backgroundBlur: frame.backgroundBlur,
				padding: frame.padding,
				borderRadius: frame.borderRadius,
				shadowIntensity: frame.shadowIntensity,
				aspectRatio,
				cursorStyle: cursor.style,
				cursorClickEffect: cursor.clickEffect,
				zoomInDurationMs: camera.zoomInDurationMs,
				zoomOutDurationMs: camera.zoomOutDurationMs,
				cursorSize: cursor.size,
				cursorSmoothing: cursor.smoothing,
				cursorSpringStiffnessMultiplier: cursor.springStiffnessMultiplier,
				cursorSpringDampingMultiplier: cursor.springDampingMultiplier,
				cursorSpringMassMultiplier: cursor.springMassMultiplier,
				cursorClickBounce: cursor.clickBounce,
				cursorClickBounceDuration: cursor.clickBounceDuration,
			}),
		[frame, cursor, camera, aspectRatio],
	);

	const { groupChanges } = appearance;
	const handleApplyBuiltInLook = useCallback(
		(lookId: BuiltInLookId) => {
			const look = BUILT_IN_LOOKS.find((item) => item.id === lookId);
			if (look) applyBuiltInLook(look, { ...groupChanges, setAspectRatio });
		},
		[groupChanges, setAspectRatio],
	);

	const {
		currentEditorPreset,
		handleApplyEditorPreset,
		handleRenameEditorPreset,
		handleUpdateEditorPreset,
		handleExportEditorPreset,
		handleImportEditorPreset,
		handleDeleteEditorPreset,
		handleSavePresetSubmit,
	} = actions;
	const { defaultLookId, handleSetDefaultLook, applyDefaultLookForNewRecording } = defaultLook;
	return useMemo(
		() => ({
			builtInLooks: BUILT_IN_LOOKS,
			activeBuiltInLookId,
			handleApplyBuiltInLook,
			editorPresets,
			activeEditorPresetId,
			presetPopoverOpen,
			setPresetPopoverOpen,
			presetNameDraft,
			setPresetNameDraft,
			currentEditorPreset,
			handleApplyEditorPreset,
			handleRenameEditorPreset,
			handleUpdateEditorPreset,
			handleExportEditorPreset,
			handleImportEditorPreset,
			handleDeleteEditorPreset,
			handleSavePresetSubmit,
			defaultLookId,
			handleSetDefaultLook,
			applyDefaultLookForNewRecording,
		}),
		[
			activeBuiltInLookId,
			handleApplyBuiltInLook,
			editorPresets,
			activeEditorPresetId,
			presetPopoverOpen,
			presetNameDraft,
			currentEditorPreset,
			handleApplyEditorPreset,
			handleRenameEditorPreset,
			handleUpdateEditorPreset,
			handleExportEditorPreset,
			handleImportEditorPreset,
			handleDeleteEditorPreset,
			handleSavePresetSubmit,
			defaultLookId,
			handleSetDefaultLook,
			applyDefaultLookForNewRecording,
		],
	);
}

/** The looks and presets as the editor root hands them to the inspector. */
export type VideoEditorPresets = ReturnType<typeof useVideoEditorPresets>;
