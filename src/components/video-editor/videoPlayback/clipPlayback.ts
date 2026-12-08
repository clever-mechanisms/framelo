import { enablePitchPreservingPlayback } from "@/lib/mediaTiming";
import {
	type ClipRegion,
	findClipAtTimelineTime,
	getClipSourceStartMs,
	getTimelineDurationMs,
	sortClipRegions,
} from "@/lib/scene/model/clips";

/** The playhead may stop at the timeline end; that is not a black gap. */
export function findPreviewClipAtTimelineTime(
	timeMs: number,
	clips: ClipRegion[],
): ClipRegion | null {
	const active = findClipAtTimelineTime(timeMs, clips);
	if (active) return active;
	const last = sortClipRegions(clips)[clips.length - 1];
	return last && Math.abs(timeMs - last.endMs) < 1e-7 ? last : null;
}

/** Timeline time of the media position inside `clip` (the clip end once the media ended). */
function readClipTimelineMs(clip: ClipRegion, video: HTMLVideoElement): number {
	if (video.ended) return clip.endMs;
	return Math.min(
		clip.endMs,
		Math.max(
			clip.startMs,
			clip.startMs + (video.currentTime * 1000 - getClipSourceStartMs(clip)) / clip.speed,
		),
	);
}

/** Empty timeline space is skipped during playback: jump to the next clip's start. */
function skipTimelineGap(timeMs: number, clips: ClipRegion[]): number {
	if (findPreviewClipAtTimelineTime(timeMs, clips)) return timeMs;
	const next = sortClipRegions(clips).find((clip) => clip.startMs > timeMs);
	return next ? next.startMs : timeMs;
}

/**
 * Source position (seconds) to seek to for timeline `timeMs` inside `clip`. Clip
 * out-points are exclusive: at the final timeline endpoint, request a frame inside
 * the clip, not EOF or the following footage.
 */
function getSourceSeekTargetSeconds(
	clip: ClipRegion,
	timeMs: number,
	sourceMs: number,
	videoDuration: number,
): number {
	const atEnd = timeMs >= clip.endMs - 1e-7;
	const targetMs = atEnd ? Math.max(getClipSourceStartMs(clip), sourceMs - 0.001) : sourceMs;
	const maxSeconds = Number.isFinite(videoDuration)
		? Math.max(0, videoDuration - 0.000001)
		: Infinity;
	return Math.max(0, Math.min(maxSeconds, targetMs / 1000));
}

/** Timeline time advances at 1x; only the source media uses the clip's speed. */
export function createClipPlayback({
	video,
	getClips,
	onTime,
	onPlaying,
	onError,
	onSourceSeek,
}: {
	video: HTMLVideoElement;
	getClips: () => ClipRegion[];
	onTime: (timelineSeconds: number, sourceSeconds: number | null) => void;
	onPlaying: (playing: boolean) => void;
	onError: (error: unknown) => void;
	onSourceSeek?: (reason: "cut" | "seek") => void;
}) {
	let timeMs = 0;
	let playing = false;
	let request: number | null = null;
	let lastTick = 0;
	let activeClip: ClipRegion | null = null;
	let playRequest = 0;
	const duration = () => getTimelineDurationMs(getClips(), 0);
	const readSourceTime = () => {
		if (!activeClip || video.seeking) return;
		timeMs = readClipTimelineMs(activeClip, video);
	};

	const pause = () => {
		playRequest++;
		playing = false;
		if (request !== null) cancelAnimationFrame(request);
		request = null;
		video.pause();
		onPlaying(false);
	};
	const playSource = () => {
		const request = ++playRequest;
		void video.play().catch((error) => {
			// A deliberate seek/pause can interrupt a pending play request.
			if (!playing || request !== playRequest) return;
			pause();
			onError(error);
		});
	};
	const seekSource = (target: number, seek: boolean) => {
		// Assigning currentTime even to its current value starts another
		// asynchronous seek in Chromium (especially disruptive at zero).
		if (Math.abs(video.currentTime - target) > 1e-8) {
			onSourceSeek?.(playing && !seek ? "cut" : "seek");
			if (playing) {
				playRequest++;
				video.pause();
			}
			video.currentTime = target;
		}
	};
	const sync = (seek = false, startSource = false) => {
		const clips = getClips();
		// Empty timeline space is skipped during playback. Clip positions and
		// paused seeks stay intact so editing a gap never moves source footage.
		if (playing) timeMs = skipTimelineGap(timeMs, clips);
		const clip = findPreviewClipAtTimelineTime(timeMs, clips);
		const sourceMs = clip
			? getClipSourceStartMs(clip) + (timeMs - clip.startMs) * clip.speed
			: null;
		if (clip && sourceMs !== null) {
			enablePitchPreservingPlayback(video);
			try {
				video.playbackRate = clip.speed;
			} catch (error) {
				pause();
				onError(error);
				return;
			}
			if (seek || clip !== activeClip) {
				seekSource(
					getSourceSeekTargetSeconds(clip, timeMs, sourceMs, video.duration),
					seek,
				);
			}
			if (playing && (startSource || seek || clip !== activeClip) && !video.seeking)
				playSource();
		} else {
			playRequest++;
			video.pause();
		}
		activeClip = clip;
		onTime(timeMs / 1000, sourceMs === null ? null : sourceMs / 1000);
	};
	const tick = (now: number) => {
		request = null;
		if (!playing) return;
		// Follow the media inside footage (buffering must not skip content).
		// With no clips loaded, elapsed real time is the fallback clock.
		if (activeClip) readSourceTime();
		else timeMs += now - lastTick;
		timeMs = Math.min(duration(), timeMs);
		lastTick = now;
		sync();
		if (!playing) return;
		if (timeMs >= duration()) {
			pause();
		} else {
			if (activeClip && !video.seeking && video.paused) playSource();
			request = requestAnimationFrame(tick);
		}
	};
	return {
		get isPlaying() {
			return playing;
		},
		play: async () => {
			if (playing || getClips().length === 0) return;
			// Include media progress since the last RAF, including reaching a cut/EOF.
			// Preserve an explicit seek to the timeline endpoint so Play restarts it.
			if (timeMs < duration()) readSourceTime();
			const restart = timeMs >= duration();
			if (restart) timeMs = 0;
			playing = true;
			onPlaying(true);
			lastTick = performance.now();
			// Resume the paused decoder in place. The last RAF timestamp can lag
			// behind it; seeking there rewinds footage and resets camera/cursor springs.
			sync(restart, true);
			if (playing) request = requestAnimationFrame(tick);
		},
		pause,
		seek: (seconds: number) => {
			timeMs = Math.max(0, Math.min(duration(), seconds * 1000));
			lastTick = performance.now();
			sync(true);
		},
		refresh: () => {
			timeMs = Math.min(timeMs, duration());
			sync(true);
		},
		dispose: pause,
	};
}
