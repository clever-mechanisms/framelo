import { type Dispatch, type SetStateAction, useSyncExternalStore } from "react";

/**
 * Committed editor playhead time in timeline seconds. The preview transport writes it at
 * most ~20 Hz while playing (see `createPlaybackTimeThrottle`) and immediately when paused
 * or seeking. Components that render the committed time subscribe with `usePlayheadTime`;
 * hooks that only need it at action time read `getTime()`. Keeping it out of React root
 * state means a playhead tick re-renders the few subscribers instead of the whole editor.
 */
export function createPlayheadStore(initialTime = 0) {
	let time = initialTime;
	const listeners = new Set<() => void>();
	const getTime = () => time;
	const setTime: Dispatch<SetStateAction<number>> = (next) => {
		const resolved = typeof next === "function" ? next(time) : next;
		if (Object.is(resolved, time)) return;
		time = resolved;
		for (const listener of listeners) listener();
	};
	const subscribe = (listener: () => void) => {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	};
	return { getTime, setTime, subscribe };
}

export type PlayheadStore = ReturnType<typeof createPlayheadStore>;

/** One editor window hosts one preview transport. */
export const editorPlayheadStore = createPlayheadStore();

/** The committed playhead time; re-renders the caller on every commit (~20 Hz while playing). */
export function usePlayheadTime(store: PlayheadStore = editorPlayheadStore): number {
	return useSyncExternalStore(store.subscribe, store.getTime, store.getTime);
}

/**
 * A value derived from the committed playhead; re-renders the caller only when the derived
 * value changes (`Object.is`), not on every tick. The selector must return a primitive or a
 * stable reference (e.g. an id), or the caller re-renders on every commit again.
 */
export function usePlayheadSelector<T>(
	selector: (timeSeconds: number) => T,
	store: PlayheadStore = editorPlayheadStore,
): T {
	const getSnapshot = () => selector(store.getTime());
	return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/** The committed playhead in whole timeline milliseconds, read at action time. */
export function getPlayheadTimeMs(store: PlayheadStore = editorPlayheadStore): number {
	return Math.round(store.getTime() * 1000);
}
