import { areDeepEqual } from "@/lib/deepEqual";
import {
	SCENE_SETTINGS_GROUPS,
	type SceneSettings,
	type SceneSettingsGroup,
} from "./sceneSettings";

type GroupUpdate<K extends SceneSettingsGroup, T> = T | ((current: SceneSettings[K]) => T);

export type SceneSettingsAction =
	| {
			type: "applySnapshot";
			settings: SceneSettings | ((current: SceneSettings) => SceneSettings);
	  }
	| {
			[K in SceneSettingsGroup]: {
				type: "patch";
				group: K;
				patch: GroupUpdate<K, Partial<SceneSettings[K]>>;
			};
	  }[SceneSettingsGroup]
	| {
			[K in SceneSettingsGroup]: {
				type: "replace";
				group: K;
				value: GroupUpdate<K, SceneSettings[K]>;
			};
	  }[SceneSettingsGroup];

/** An update value, or the result of an updater called with the current group. */
function resolveUpdate(update: unknown, current: unknown): unknown {
	return typeof update === "function" ? update(current) : update;
}

/**
 * Settings state for the editor. Only the groups an action changes get a new object, so
 * consumers can key work on a group (or on a field) and skip it when that group is untouched:
 * - `applySnapshot` replaces the whole scene in one step (project load, saved looks) and keeps
 *   every group that is structurally unchanged;
 * - `patch` merges fields into one group; unchanged fields leave the state as it was;
 * - `replace` swaps one group (an updater can return the current group to keep it).
 */
export function sceneSettingsReducer(
	state: SceneSettings,
	action: SceneSettingsAction,
): SceneSettings {
	switch (action.type) {
		case "applySnapshot": {
			const next =
				typeof action.settings === "function" ? action.settings(state) : action.settings;
			let changed = false;
			const merged = { ...state };
			for (const group of SCENE_SETTINGS_GROUPS) {
				if (areDeepEqual(state[group], next[group])) continue;
				(merged as Record<SceneSettingsGroup, unknown>)[group] = next[group];
				changed = true;
			}
			return changed ? merged : state;
		}
		case "patch": {
			const current = state[action.group] as unknown as Record<string, unknown>;
			const patch = resolveUpdate(action.patch, current) as Record<string, unknown>;
			const changed = Object.keys(patch).some((key) => !Object.is(current[key], patch[key]));
			if (!changed) return state;
			return { ...state, [action.group]: { ...current, ...patch } };
		}
		case "replace": {
			const value = resolveUpdate(action.value, state[action.group]);
			if (Object.is(value, state[action.group])) return state;
			return { ...state, [action.group]: value };
		}
	}
}
