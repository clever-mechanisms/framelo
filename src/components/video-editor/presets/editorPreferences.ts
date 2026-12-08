import {
	DEFAULT_BORDER_RADIUS_PERCENT,
	legacyBorderRadiusPixelsToPercent,
	normalizeProjectEditor,
	type ProjectEditorState,
	stripPersistedDevMotionBlurSettings,
} from "@/lib/project/projectPersistence";
import {
	type SceneProjectFields,
	sceneSettingsFromProjectFields,
	sceneSettingsToProjectFields,
} from "@/lib/scene/sceneProjectFields";
import {
	DEFAULT_SCENE_SETTINGS,
	normalizeSceneSettings,
	type SceneSettings,
} from "@/lib/scene/sceneSettings";
import { loadAppSetting, saveAppSetting } from "../../../lib/appSettings";
import {
	DEFAULT_SILENCE_REMOVAL_OPTIONS,
	normalizeSilenceRemovalOptions,
	type SilenceRemovalOptions,
} from "../edits/silenceRemovalOptions";
import { type ExportPreferences, normalizeExportPreferences } from "./exportPreferences";

/**
 * Scene fields that preferences and saved looks never keep: they belong to one recording (crop,
 * keystroke overlay) or to one project's camera (engine, classic mode, smoothness).
 */
type NonPreferenceSceneKey =
	| "cropRegion"
	| "zoomSmoothness"
	| "zoomClassicMode"
	| "zoomEngine"
	| "keystrokeOverlay";

/** The scene fields editor preferences keep, under their flat on-disk keys. */
type PreferenceSceneFields = Omit<SceneProjectFields, NonPreferenceSceneKey>;

type PersistedEditorControls = PreferenceSceneFields & Pick<ProjectEditorState, "aspectRatio">;

function toPreferenceSceneFields(fields: SceneProjectFields): PreferenceSceneFields {
	const {
		cropRegion: _cropRegion,
		zoomSmoothness: _zoomSmoothness,
		zoomClassicMode: _zoomClassicMode,
		zoomEngine: _zoomEngine,
		keystrokeOverlay: _keystrokeOverlay,
		...preferenceFields
	} = fields;
	return preferenceFields;
}

const DEFAULT_PREFERENCE_SCENE_FIELDS = toPreferenceSceneFields(
	sceneSettingsToProjectFields(normalizeSceneSettings({})),
);
const PREFERENCE_SCENE_KEYS = Object.keys(
	DEFAULT_PREFERENCE_SCENE_FIELDS,
) as (keyof PreferenceSceneFields)[];

type PresetAutoCaptionSettings = ProjectEditorState["autoCaptionSettings"];
type PresetCropRegion = ProjectEditorState["cropRegion"];
type PresetWebcamSettings = Omit<ProjectEditorState["webcam"], "sourcePath" | "visibleRanges">;

export interface EditorPresetSnapshot extends Omit<PersistedEditorControls, "webcam"> {
	borderRadiusUnit: "percent";
	cropRegion: PresetCropRegion;
	webcam: PresetWebcamSettings;
	autoCaptionSettings: PresetAutoCaptionSettings;
}

export interface EditorPreset {
	id: string;
	name: string;
	createdAt: string;
	updatedAt: string;
	snapshot: EditorPresetSnapshot;
}

export interface EditorPreferences extends PersistedEditorControls, ExportPreferences {
	borderRadiusUnit: "percent";
	customAspectWidth: string;
	customAspectHeight: string;
	customWallpapers: string[];
	autoApplyFreshRecordingAutoZooms: boolean;
	whisperExecutablePath: string | null;
	whisperModelPath: string | null;
	/** Audio tab "Remove silences" options, kept across sessions. */
	silenceRemoval: SilenceRemovalOptions;
}

export const EDITOR_PREFERENCES_STORAGE_KEY = "framelo.editor.preferences";
export const EDITOR_PRESETS_STORAGE_KEY = "framelo.editor.presets";

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
	...DEFAULT_PREFERENCE_SCENE_FIELDS,
	borderRadiusUnit: "percent",
	aspectRatio: normalizeProjectEditor({}).aspectRatio,
	...normalizeExportPreferences({}),
	customAspectWidth: "16",
	customAspectHeight: "9",
	customWallpapers: [],
	autoApplyFreshRecordingAutoZooms: true,
	whisperExecutablePath: null,
	whisperModelPath: null,
	silenceRemoval: DEFAULT_SILENCE_REMOVAL_OPTIONS,
};

function normalizeBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function normalizePositiveIntegerString(value: unknown, fallback: string): string {
	if (typeof value !== "string" || value.trim().length === 0) {
		return fallback;
	}

	const parsed = Number.parseInt(value, 10);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		return fallback;
	}

	return String(parsed);
}

function normalizeCustomWallpapers(value: unknown, fallback: string[]): string[] {
	if (!Array.isArray(value)) {
		return fallback;
	}

	return Array.from(
		new Set(
			value.filter((item): item is string => typeof item === "string" && item.length > 0),
		),
	);
}

function normalizeNullablePath(value: unknown): string | null {
	if (typeof value !== "string") {
		return null;
	}

	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function normalizePresetAutoCaptionSettings(value: unknown): PresetAutoCaptionSettings {
	return normalizeProjectEditor({
		autoCaptionSettings:
			value && typeof value === "object" ? (value as PresetAutoCaptionSettings) : undefined,
	}).autoCaptionSettings;
}

export function normalizeEditorPresetSnapshot(candidate: unknown): EditorPresetSnapshot {
	const normalizedPreferences = normalizeEditorPreferences(candidate);
	const raw =
		candidate && typeof candidate === "object"
			? (candidate as Partial<EditorPresetSnapshot>)
			: {};
	const normalizedCropRegion = normalizeSceneSettings({ cropRegion: raw.cropRegion }).crop;
	const normalizedControls = normalizeEditorControls(
		normalizedPreferences,
		normalizedPreferences,
	);
	const {
		sourcePath: _sourcePath,
		visibleRanges: _visibleRanges,
		...webcam
	} = normalizedControls.webcam;

	return {
		...normalizedControls,
		borderRadiusUnit: "percent",
		webcam,
		cropRegion: normalizedCropRegion,
		autoCaptionSettings: normalizePresetAutoCaptionSettings(raw.autoCaptionSettings),
	};
}

export function normalizePresetName(value: unknown): string | null {
	if (typeof value !== "string") {
		return null;
	}

	const trimmed = value.trim().replaceAll(/\s+/g, " ");
	return trimmed.length > 0 ? trimmed : null;
}

function normalizePresetTimestamp(value: unknown, fallback: string): string {
	if (typeof value !== "string") {
		return fallback;
	}

	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback;
}

function normalizeEditorPreset(candidate: unknown): EditorPreset | null {
	if (!candidate || typeof candidate !== "object") {
		return null;
	}

	const raw = candidate as Partial<EditorPreset>;
	const name = normalizePresetName(raw.name);
	if (!name) {
		return null;
	}

	const timestamp = new Date().toISOString();
	const id =
		typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id : crypto.randomUUID();

	return {
		id,
		name,
		createdAt: normalizePresetTimestamp(raw.createdAt, timestamp),
		updatedAt: normalizePresetTimestamp(raw.updatedAt, timestamp),
		snapshot: normalizeEditorPresetSnapshot(raw.snapshot),
	};
}

function normalizeEditorPresets(candidates: unknown): EditorPreset[] {
	if (!Array.isArray(candidates)) {
		return [];
	}

	return candidates
		.map((item) => normalizeEditorPreset(item))
		.filter((preset): preset is EditorPreset => preset !== null)
		.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function serializeEditorPresetSnapshot(snapshot: EditorPresetSnapshot): string {
	return JSON.stringify(normalizeEditorPresetSnapshot(snapshot));
}

function normalizeEditorControls(
	raw: Partial<EditorPreferences>,
	fallback: EditorPreferences,
): PersistedEditorControls {
	const sanitizedRaw = stripPersistedDevMotionBlurSettings(raw) as Partial<EditorPreferences>;
	// Each stored field over the fallback's; the zoom blur tuning is never kept.
	const candidate: Partial<Record<keyof PreferenceSceneFields, unknown>> = {};
	for (const key of PREFERENCE_SCENE_KEYS) {
		if (key === "zoomMotionBlurTuning") continue;
		candidate[key] = sanitizedRaw[key] ?? fallback[key];
	}

	return {
		...toPreferenceSceneFields(sceneSettingsToProjectFields(normalizeSceneSettings(candidate))),
		aspectRatio: normalizeProjectEditor({
			aspectRatio: sanitizedRaw.aspectRatio ?? fallback.aspectRatio,
		}).aspectRatio,
	};
}

export function normalizeEditorPreferences(
	candidate: unknown,
	fallback: EditorPreferences = DEFAULT_EDITOR_PREFERENCES,
): EditorPreferences {
	const raw =
		candidate && typeof candidate === "object" ? (candidate as Partial<EditorPreferences>) : {};
	const controls =
		raw.borderRadiusUnit === "percent" || typeof raw.borderRadius !== "number"
			? raw
			: {
					...raw,
					borderRadius:
						raw.borderRadius === 0
							? DEFAULT_BORDER_RADIUS_PERCENT
							: legacyBorderRadiusPixelsToPercent(raw.borderRadius),
				};

	return {
		...normalizeEditorControls(controls, fallback),
		...normalizeExportPreferences({ ...fallback, ...raw }),
		borderRadiusUnit: "percent",
		customAspectWidth: normalizePositiveIntegerString(
			raw.customAspectWidth,
			fallback.customAspectWidth,
		),
		customAspectHeight: normalizePositiveIntegerString(
			raw.customAspectHeight,
			fallback.customAspectHeight,
		),
		customWallpapers: normalizeCustomWallpapers(
			raw.customWallpapers,
			fallback.customWallpapers,
		),
		autoApplyFreshRecordingAutoZooms: normalizeBoolean(
			raw.autoApplyFreshRecordingAutoZooms,
			fallback.autoApplyFreshRecordingAutoZooms,
		),
		whisperExecutablePath:
			normalizeNullablePath(raw.whisperExecutablePath) ?? fallback.whisperExecutablePath,
		whisperModelPath: normalizeNullablePath(raw.whisperModelPath) ?? fallback.whisperModelPath,
		silenceRemoval: normalizeSilenceRemovalOptions(
			raw.silenceRemoval ?? fallback.silenceRemoval,
		),
	};
}

/** The current scene as a saved look (the webcam style without its footage). */
export function createEditorPresetSnapshot(
	settings: SceneSettings,
	aspectRatio: PersistedEditorControls["aspectRatio"],
	autoCaptionSettings: PresetAutoCaptionSettings,
): EditorPresetSnapshot {
	const fields = sceneSettingsToProjectFields(settings);
	const { sourcePath: _sourcePath, visibleRanges: _visibleRanges, ...webcam } = fields.webcam;
	return {
		...toPreferenceSceneFields(fields),
		borderRadiusUnit: "percent",
		cropRegion: fields.cropRegion,
		webcam,
		aspectRatio,
		autoCaptionSettings,
	};
}

/**
 * The scene with a saved look applied in one step. The webcam keeps its footage; the zoom engine,
 * classic mode and keystroke overlay are not part of a look and stay as they are.
 */
export function applyEditorPresetSnapshot(
	current: SceneSettings,
	snapshot: EditorPresetSnapshot,
): SceneSettings {
	const {
		borderRadiusUnit: _borderRadiusUnit,
		aspectRatio: _aspectRatio,
		autoCaptionSettings: _autoCaptionSettings,
		cropRegion,
		webcam,
		...look
	} = snapshot;
	return sceneSettingsFromProjectFields({
		...sceneSettingsToProjectFields(current),
		...look,
		cropRegion,
		webcam: {
			...webcam,
			sourcePath: current.webcam.sourcePath,
			visibleRanges: current.webcam.visibleRanges,
		},
	});
}

/**
 * The scene a new editor starts with: the preferences' look, cursor and motion, and the
 * new-scene defaults for the scene fields preferences do not keep (crop, zoom engine, classic
 * mode, smoothness, keystroke overlay). Preference keys outside the scene are ignored.
 */
export function sceneSettingsFromEditorPreferences(preferences: EditorPreferences): SceneSettings {
	return sceneSettingsFromProjectFields({
		...sceneSettingsToProjectFields(DEFAULT_SCENE_SETTINGS),
		...preferences,
	});
}

export function loadEditorPreferences(): EditorPreferences {
	const persisted = loadAppSetting<unknown>(EDITOR_PREFERENCES_STORAGE_KEY);
	if (persisted !== null) {
		return normalizeEditorPreferences(persisted);
	}

	try {
		const stored = globalThis.localStorage?.getItem(EDITOR_PREFERENCES_STORAGE_KEY);
		if (!stored) {
			return DEFAULT_EDITOR_PREFERENCES;
		}

		return normalizeEditorPreferences(JSON.parse(stored));
	} catch {
		return DEFAULT_EDITOR_PREFERENCES;
	}
}

export function saveEditorPreferences(preferences: Partial<EditorPreferences>): void {
	try {
		const current = loadEditorPreferences();
		const merged = normalizeEditorPreferences({ ...current, ...preferences }, current);
		const persisted = stripPersistedDevMotionBlurSettings(merged);
		saveAppSetting(EDITOR_PREFERENCES_STORAGE_KEY, persisted);
		saveLocalStorageJson(EDITOR_PREFERENCES_STORAGE_KEY, persisted);
	} catch {
		// Ignore storage failures so editor controls still work.
	}
}

function saveLocalStorageJson(key: string, value: unknown): boolean {
	try {
		if (globalThis.localStorage === undefined) {
			return false;
		}

		globalThis.localStorage.setItem(key, JSON.stringify(value));
		return true;
	} catch {
		return false;
	}
}

export function loadEditorPresets(): EditorPreset[] {
	const persisted = loadAppSetting<unknown>(EDITOR_PRESETS_STORAGE_KEY);
	if (persisted !== null) {
		return normalizeEditorPresets(persisted);
	}

	try {
		const stored = globalThis.localStorage?.getItem(EDITOR_PRESETS_STORAGE_KEY);
		if (!stored) {
			return [];
		}

		return normalizeEditorPresets(JSON.parse(stored));
	} catch {
		return [];
	}
}

export function saveEditorPresets(presets: EditorPreset[]): boolean {
	try {
		const normalized = normalizeEditorPresets(presets);
		const persistedToAppSettings = saveAppSetting(EDITOR_PRESETS_STORAGE_KEY, normalized);
		const persistedToLocalStorage = saveLocalStorageJson(
			EDITOR_PRESETS_STORAGE_KEY,
			normalized,
		);
		return persistedToAppSettings || persistedToLocalStorage;
	} catch {
		// Ignore storage failures so editor controls still work.
		return false;
	}
}
