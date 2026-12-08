import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import type { Translator } from "@/contexts/I18nContext";
import {
	type EditorPreset,
	type EditorPresetSnapshot,
	saveEditorPresets,
	serializeEditorPresetSnapshot,
} from "./editorPreferences";
import {
	importEditorPresetIntoList,
	renameEditorPresetInList,
	updateEditorPresetInList,
} from "./editorPresetOps";
import {
	downloadLookJson,
	getLookExportFileName,
	type LookImportFailureReason,
	serializeLookForExport,
} from "./lookTransfer";

interface UseEditorPresetsParams {
	t: Translator;
	currentSnapshot: EditorPresetSnapshot;
	applySnapshot: (snapshot: EditorPresetSnapshot) => void;
	editorPresets: EditorPreset[];
	setEditorPresets: Dispatch<SetStateAction<EditorPreset[]>>;
	activePresetId: string | null;
	setActivePresetId: Dispatch<SetStateAction<string | null>>;
	presetPopoverOpen: boolean;
	presetNameDraft: string;
	setPresetNameDraft: Dispatch<SetStateAction<string>>;
}

function getImportErrorMessage(t: Translator, reason: LookImportFailureReason): string {
	if (reason === "file_too_large") {
		return t("editor.presets.errors.importTooLarge", "This look file is too large to import.");
	}
	if (reason === "unsupported_version") {
		return t(
			"editor.presets.errors.importUnsupportedVersion",
			"This look file version is not supported.",
		);
	}
	return t("editor.presets.errors.importInvalid", "This file is not a valid Framelo look JSON.");
}

export function useEditorPresets({
	t,
	currentSnapshot,
	applySnapshot,
	editorPresets,
	setEditorPresets,
	activePresetId,
	setActivePresetId,
	presetPopoverOpen,
	presetNameDraft,
	setPresetNameDraft,
}: UseEditorPresetsParams) {
	const currentSignature = useMemo(
		() => serializeEditorPresetSnapshot(currentSnapshot),
		[currentSnapshot],
	);
	const currentEditorPreset = useMemo(
		() => editorPresets.find((preset) => preset.id === activePresetId) ?? null,
		[activePresetId, editorPresets],
	);

	useEffect(() => {
		if (
			currentEditorPreset &&
			serializeEditorPresetSnapshot(currentEditorPreset.snapshot) === currentSignature
		) {
			return;
		}

		const matchingPreset =
			editorPresets.find(
				(preset) => serializeEditorPresetSnapshot(preset.snapshot) === currentSignature,
			) ?? null;
		const nextActiveId = matchingPreset?.id ?? null;
		if (nextActiveId !== activePresetId) setActivePresetId(nextActiveId);
	}, [activePresetId, currentEditorPreset, currentSignature, editorPresets, setActivePresetId]);

	useEffect(() => {
		if (!presetPopoverOpen) setPresetNameDraft("");
	}, [presetPopoverOpen, setPresetNameDraft]);

	const handleApplyEditorPreset = useCallback(
		(presetId: string) => {
			const preset = editorPresets.find((item) => item.id === presetId);
			if (!preset) return;
			setActivePresetId(preset.id);
			applySnapshot(preset.snapshot);
		},
		[applySnapshot, editorPresets, setActivePresetId],
	);

	const handleSaveEditorPreset = useCallback(
		(name: string) => {
			const normalizedName = name.trim().replaceAll(/\s+/g, " ");
			if (!normalizedName) {
				toast.error(t("editor.presets.errors.nameRequired", "Enter a name for the look."));
				return false;
			}
			if (
				editorPresets.some(
					(preset) =>
						preset.name.toLocaleLowerCase() === normalizedName.toLocaleLowerCase(),
				)
			) {
				toast.error(
					t(
						"editor.presets.errors.duplicateName",
						"A look with that name already exists.",
					),
				);
				return false;
			}

			const timestamp = new Date().toISOString();
			const nextPreset: EditorPreset = {
				id: crypto.randomUUID(),
				name: normalizedName,
				createdAt: timestamp,
				updatedAt: timestamp,
				snapshot: currentSnapshot,
			};
			const nextPresets = [nextPreset, ...editorPresets];
			if (!saveEditorPresets(nextPresets)) {
				toast.error(
					t(
						"editor.presets.errors.saveFailed",
						"Could not save that look. Check your browser storage settings and try again.",
					),
				);
				return false;
			}
			setEditorPresets(nextPresets);
			setActivePresetId(nextPreset.id);
			toast.success(
				t("editor.presets.toasts.saved", 'Saved look "{{name}}"', {
					name: normalizedName,
				}),
			);
			return true;
		},
		[currentSnapshot, editorPresets, setActivePresetId, setEditorPresets, t],
	);

	const handleRenameEditorPreset = useCallback(
		(presetId: string, nextName: string) => {
			const result = renameEditorPresetInList(editorPresets, presetId, nextName);
			if (!result.ok) {
				if (result.reason === "name_required") {
					toast.error(
						t("editor.presets.errors.nameRequired", "Enter a name for the look."),
					);
				} else if (result.reason === "duplicate_name") {
					toast.error(
						t(
							"editor.presets.errors.duplicateName",
							"A look with that name already exists.",
						),
					);
				}
				return false;
			}
			if (!result.changed) return true;
			if (!saveEditorPresets(result.presets)) {
				toast.error(
					t(
						"editor.presets.errors.saveFailed",
						"Could not save that look. Check your browser storage settings and try again.",
					),
				);
				return false;
			}
			setEditorPresets(result.presets);
			toast.success(
				t("editor.presets.toasts.renamed", 'Renamed look to "{{name}}"', {
					name: result.name,
				}),
			);
			return true;
		},
		[editorPresets, setEditorPresets, t],
	);

	const handleUpdateEditorPreset = useCallback(
		(presetId: string) => {
			const result = updateEditorPresetInList(editorPresets, presetId, currentSnapshot);
			if (!result.ok) return false;
			if (!saveEditorPresets(result.presets)) {
				toast.error(
					t(
						"editor.presets.errors.saveFailed",
						"Could not save that look. Check your browser storage settings and try again.",
					),
				);
				return false;
			}
			setEditorPresets(result.presets);
			setActivePresetId(presetId);
			toast.success(
				t("editor.presets.toasts.updated", 'Updated look "{{name}}"', {
					name: result.name,
				}),
			);
			return true;
		},
		[currentSnapshot, editorPresets, setActivePresetId, setEditorPresets, t],
	);

	const handleExportEditorPreset = useCallback(
		(presetId: string) => {
			const preset = editorPresets.find((item) => item.id === presetId);
			if (!preset) return false;
			const json = serializeLookForExport(preset);
			downloadLookJson(getLookExportFileName(preset.name), json);
			toast.success(
				t("editor.presets.toasts.exported", 'Exported look "{{name}}"', {
					name: preset.name,
				}),
			);
			return true;
		},
		[editorPresets, t],
	);

	const handleImportEditorPreset = useCallback(
		(rawJson: string) => {
			const result = importEditorPresetIntoList(editorPresets, rawJson);
			if (!result.ok) {
				toast.error(getImportErrorMessage(t, result.reason));
				return false;
			}
			if (!saveEditorPresets(result.presets)) {
				toast.error(
					t(
						"editor.presets.errors.saveFailed",
						"Could not save that look. Check your browser storage settings and try again.",
					),
				);
				return false;
			}
			setEditorPresets(result.presets);
			toast.success(
				t("editor.presets.toasts.imported", 'Imported look "{{name}}"', {
					name: result.preset.name,
				}),
			);
			return true;
		},
		[editorPresets, setEditorPresets, t],
	);

	const handleDeleteEditorPreset = useCallback(
		(presetId: string) => {
			const preset = editorPresets.find((item) => item.id === presetId);
			if (!preset) return;
			const nextPresets = editorPresets.filter((item) => item.id !== presetId);
			if (!saveEditorPresets(nextPresets)) {
				toast.error(
					t(
						"editor.presets.errors.deleteFailed",
						"Could not delete that look. Check your browser storage settings and try again.",
					),
				);
				return;
			}
			setEditorPresets(nextPresets);
			if (preset.id === activePresetId) setActivePresetId(null);
			toast.success(
				t("editor.presets.toasts.deleted", 'Deleted look "{{name}}"', {
					name: preset.name,
				}),
			);
		},
		[activePresetId, editorPresets, setActivePresetId, setEditorPresets, t],
	);

	/** Saves the drafted name; returns whether the look was saved. */
	const handleSavePresetSubmit = useCallback(() => {
		const saved = handleSaveEditorPreset(presetNameDraft);
		if (saved) setPresetNameDraft("");
		return saved;
	}, [handleSaveEditorPreset, presetNameDraft, setPresetNameDraft]);

	return {
		currentEditorPreset,
		handleApplyEditorPreset,
		handleRenameEditorPreset,
		handleUpdateEditorPreset,
		handleExportEditorPreset,
		handleImportEditorPreset,
		handleDeleteEditorPreset,
		handleSavePresetSubmit,
	};
}
