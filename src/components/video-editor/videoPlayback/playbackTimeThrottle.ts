/** Editor-wide React playhead updates while playing (~20Hz instead of every frame). */
export const PLAYBACK_TIME_COMMIT_INTERVAL_MS = 50;
/** Larger moves (seeks, skipped gaps) are committed immediately. */
const PLAYBACK_TIME_JUMP_SECONDS = 0.25;

type PlayheadListener = (timelineSeconds: number) => void;

/**
 * Per-frame playhead channel. The editor commits React state at a lower rate during
 * playback; cheap DOM consumers (the timeline playhead) subscribe here for every frame.
 */
export function createPlayheadChannel() {
	const listeners = new Set<PlayheadListener>();
	let playing = false;
	let time = 0;
	return {
		get isPlaying() {
			return playing;
		},
		get time() {
			return time;
		},
		publish(nextTime: number, nextPlaying: boolean) {
			time = nextTime;
			playing = nextPlaying;
			for (const listener of listeners) listener(nextTime);
		},
		subscribe(listener: PlayheadListener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

/** One editor window hosts one preview transport; hover previews do not publish here. */
export const editorPlayheadChannel = createPlayheadChannel();

/**
 * Forward transport time to React state at most every `intervalMs` while playing.
 * Paused updates, seeks/jumps and the final position on pause are always committed,
 * so the editor state is exact whenever playback is not running.
 */
export function createPlaybackTimeThrottle({
	commitTime,
	commitPlaying,
	onFrame,
	intervalMs = PLAYBACK_TIME_COMMIT_INTERVAL_MS,
	now = () => performance.now(),
}: {
	commitTime: (timelineSeconds: number) => void;
	commitPlaying: (playing: boolean) => void;
	onFrame?: (timelineSeconds: number, playing: boolean) => void;
	intervalMs?: number;
	now?: () => number;
}) {
	let playing = false;
	let latestTime: number | null = null;
	let pendingTime: number | null = null;
	let lastCommittedTime: number | null = null;
	let lastCommitAt = Number.NEGATIVE_INFINITY;

	const flush = () => {
		if (pendingTime === null) return;
		const time = pendingTime;
		pendingTime = null;
		lastCommittedTime = time;
		lastCommitAt = now();
		commitTime(time);
	};

	return {
		onTimeUpdate(time: number) {
			latestTime = time;
			pendingTime = time;
			onFrame?.(time, playing);
			if (
				!playing ||
				lastCommittedTime === null ||
				Math.abs(time - lastCommittedTime) > PLAYBACK_TIME_JUMP_SECONDS ||
				now() - lastCommitAt >= intervalMs
			) {
				flush();
			}
		},
		onPlayStateChange(nextPlaying: boolean) {
			// Commit the exact transport position before the editor sees the pause.
			if (!nextPlaying) flush();
			playing = nextPlaying;
			if (latestTime !== null) onFrame?.(latestTime, nextPlaying);
			commitPlaying(nextPlaying);
		},
		flush,
	};
}
