// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/presets.rs
// (PresetsStore { presets, default }, get_default_preset), apps/desktop/src/utils/createPresets.ts
// (setDefault, deletePreset) and apps/desktop/src-tauri/src/recording.rs
// (project_config_from_recording: the default preset seeds the config of every new recording).
//
// Framelo keeps the saved looks list as it was (`framelo.editor.presets`) and stores the default
// separately, by look id instead of Cap's list index, so reordering or deleting other looks never
// moves the default. Deleting the default look clears it (Cap falls back to the first preset).
import { useSyncExternalStore } from "react";
import { DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import { loadAppSetting, saveAppSetting } from "../../../lib/appSettings";
import type { EditorPreset, EditorPresetSnapshot } from "./editorPreferences";

export const EDITOR_DEFAULT_LOOK_STORAGE_KEY = "framelo.editor.defaultLook";

/** A stored default look id, or null for "no default" (new recordings keep the last-used settings). */
export function normalizeDefaultLookId(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

/**
 * The look new recordings start from, or null when none is set or it no longer exists.
 * Cap's `get_default_preset`, looked up by id.
 */
export function resolveDefaultLook(
	presets: readonly EditorPreset[],
	defaultLookId: string | null,
): EditorPreset | null {
	if (!defaultLookId) return null;
	return presets.find((preset) => preset.id === defaultLookId) ?? null;
}

/** The default id after the looks list changed: kept while its look exists, otherwise cleared. */
export function reconcileDefaultLookId(
	defaultLookId: string | null,
	presets: readonly EditorPreset[],
): string | null {
	return resolveDefaultLook(presets, defaultLookId) ? defaultLookId : null;
}

/**
 * The part of a look that applies to a new recording. Like Cap (`Preset::resolve`, the recording's
 * own timeline replaces the preset's), what belongs to the recording itself stays fresh:
 * - the crop is the full frame (a crop frames one particular screen, so it is source-scoped like
 *   zooms and trims, and Framelo never carries it over between recordings);
 * - captions stay off until they are generated for this recording; their style comes from the look.
 * Background, frame, color, cursor, motion, webcam style and aspect ratio come from the look.
 */
export function getNewRecordingLookSnapshot(snapshot: EditorPresetSnapshot): EditorPresetSnapshot {
	return {
		...snapshot,
		cropRegion: { ...DEFAULT_CROP_REGION },
		autoCaptionSettings: { ...snapshot.autoCaptionSettings, enabled: false },
	};
}

const listeners = new Set<() => void>();
let cachedDefaultLookId: string | null | undefined;

function readStoredDefaultLookId(): string | null {
	const persisted = loadAppSetting<unknown>(EDITOR_DEFAULT_LOOK_STORAGE_KEY);
	if (persisted !== null) return normalizeDefaultLookId(persisted);
	try {
		const stored = globalThis.localStorage?.getItem(EDITOR_DEFAULT_LOOK_STORAGE_KEY);
		return stored ? normalizeDefaultLookId(JSON.parse(stored)) : null;
	} catch {
		return null;
	}
}

export function loadDefaultLookId(): string | null {
	if (cachedDefaultLookId === undefined) cachedDefaultLookId = readStoredDefaultLookId();
	return cachedDefaultLookId;
}

/** Cap's `setDefault`. Returns whether the choice was stored. */
export function saveDefaultLookId(id: string | null): boolean {
	const next = normalizeDefaultLookId(id);
	// "" rather than null in app settings: a null there reads as "not set" and would fall back to
	// a localStorage value that may still hold the previous id.
	let persisted = saveAppSetting(EDITOR_DEFAULT_LOOK_STORAGE_KEY, next ?? "");
	try {
		if (globalThis.localStorage !== undefined) {
			globalThis.localStorage.setItem(EDITOR_DEFAULT_LOOK_STORAGE_KEY, JSON.stringify(next));
			persisted = true;
		}
	} catch {
		// Electron app settings may still have stored it.
	}
	if (!persisted) return false;
	cachedDefaultLookId = next;
	for (const listener of listeners) listener();
	return true;
}

/** Test hook: forget the cached value so the next load reads storage again. */
export function resetDefaultLookCacheForTests() {
	cachedDefaultLookId = undefined;
}

function subscribeDefaultLookId(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** The default look id, shared by the Look tab and Preferences in this window. */
export function useDefaultLookId(): string | null {
	return useSyncExternalStore(subscribeDefaultLookId, loadDefaultLookId, loadDefaultLookId);
}

/** The default look's snapshot for a new recording, read from storage, or null when none is set. */
export function loadNewRecordingLookSnapshot(
	presets: readonly EditorPreset[],
): EditorPresetSnapshot | null {
	const look = resolveDefaultLook(presets, loadDefaultLookId());
	return look ? getNewRecordingLookSnapshot(look.snapshot) : null;
}
