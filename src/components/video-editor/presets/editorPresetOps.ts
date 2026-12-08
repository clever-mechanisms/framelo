import {
	type EditorPreset,
	type EditorPresetSnapshot,
	normalizePresetName,
} from "./editorPreferences";
import {
	deduplicateLookName,
	type LookImportFailureReason,
	parseImportedLookJson,
} from "./lookTransfer";

export type PresetRenameResult =
	| { ok: true; presets: EditorPreset[]; name: string; changed: boolean }
	| { ok: false; reason: "not_found" | "name_required" | "duplicate_name" };

export type PresetUpdateResult =
	| { ok: true; presets: EditorPreset[]; name: string }
	| { ok: false; reason: "not_found" };

export type PresetImportListResult =
	| { ok: true; presets: EditorPreset[]; preset: EditorPreset }
	| { ok: false; reason: LookImportFailureReason };

/** Rejects blank names and names another look already uses. */
export function renameEditorPresetInList(
	presets: readonly EditorPreset[],
	presetId: string,
	rawName: string,
	updatedAt = new Date().toISOString(),
): PresetRenameResult {
	const existing = presets.find((item) => item.id === presetId);
	if (!existing) return { ok: false, reason: "not_found" };

	const normalizedName = normalizePresetName(rawName);
	if (!normalizedName) return { ok: false, reason: "name_required" };

	const hasConflict = presets.some(
		(item) =>
			item.id !== presetId &&
			item.name.toLocaleLowerCase() === normalizedName.toLocaleLowerCase(),
	);
	if (hasConflict) return { ok: false, reason: "duplicate_name" };

	if (existing.name === normalizedName) {
		return { ok: true, presets: [...presets], name: normalizedName, changed: false };
	}

	const nextPresets = presets.map((item) =>
		item.id === presetId ? { ...item, name: normalizedName, updatedAt } : item,
	);
	return { ok: true, presets: nextPresets, name: normalizedName, changed: true };
}

export function updateEditorPresetInList(
	presets: readonly EditorPreset[],
	presetId: string,
	snapshot: EditorPresetSnapshot,
	updatedAt = new Date().toISOString(),
): PresetUpdateResult {
	const existing = presets.find((item) => item.id === presetId);
	if (!existing) return { ok: false, reason: "not_found" };

	const updatedPreset: EditorPreset = { ...existing, snapshot, updatedAt };
	const nextPresets = [updatedPreset, ...presets.filter((item) => item.id !== presetId)];
	return { ok: true, presets: nextPresets, name: existing.name };
}

/** Parses, validates, deduplicates ID/name, and prepends an imported look to the preset list. */
export function importEditorPresetIntoList(
	presets: readonly EditorPreset[],
	rawJson: string,
	options: { id?: string; timestamp?: string } = {},
): PresetImportListResult {
	const parsed = parseImportedLookJson(rawJson);
	if (!parsed.ok) return parsed;

	const uniqueName = deduplicateLookName(parsed.name, presets);
	const timestamp = options.timestamp ?? new Date().toISOString();
	const id = options.id ?? crypto.randomUUID();
	const preset: EditorPreset = {
		id,
		name: uniqueName,
		createdAt: timestamp,
		updatedAt: timestamp,
		snapshot: parsed.snapshot,
	};
	return { ok: true, presets: [preset, ...presets], preset };
}
