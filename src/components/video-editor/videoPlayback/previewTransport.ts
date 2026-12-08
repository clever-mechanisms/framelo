import type { ClipRegion } from "@/lib/scene/model/clips";
import { createClipPlayback } from "./clipPlayback";

// Playback of the preview's source video over the clip timeline, feeding the scene engine
// its clock and the seek state the camera snaps on.

export type ClipPlayback = ReturnType<typeof createClipPlayback>;

/** The playback state the transport drives (PreviewSceneEngine). */
export interface PreviewTransportTarget {
	readonly clipRegions: ClipRegion[];
	/** Timeline time in seconds. */
	timelineTime: number;
	/** Source media time in milliseconds. */
	sourceTimeMs: number;
	isPlaying: boolean;
	isSeeking: boolean;
	snapPausedFrame: boolean;
	transport: ClipPlayback | null;
	wake(): void;
	/** Composes the current frame now instead of on the next tick. */
	composeNow(): void;
	reportPlaybackError(message: string): void;
}

export interface PreviewTransportEvents {
	autoPlay: boolean;
	onTimeUpdate: (time: number) => void;
	onPlayStateChange: (playing: boolean) => void;
}

/** Starts the clip transport on `video`; returns its teardown. */
export function startPreviewTransport(
	target: PreviewTransportTarget,
	video: HTMLVideoElement,
	{ autoPlay, onTimeUpdate, onPlayStateChange }: PreviewTransportEvents,
): () => void {
	let preserveCameraAcrossCut = false;
	const transport = createClipPlayback({
		video,
		getClips: () => target.clipRegions,
		onSourceSeek: (reason) => {
			preserveCameraAcrossCut = reason === "cut";
		},
		onTime: (time, source) => {
			target.timelineTime = time;
			if (source !== null) target.sourceTimeMs = source * 1000;
			target.wake();
			onTimeUpdate(time);
		},
		onPlaying: (playing) => {
			target.isPlaying = playing;
			target.wake();
			onPlayStateChange(playing);
		},
		onError: (error) =>
			target.reportPlaybackError(error instanceof Error ? error.message : String(error)),
	});
	target.transport = transport;
	transport.seek(target.timelineTime);
	if (autoPlay) void transport.play().catch((error) => target.reportPlaybackError(String(error)));
	const handleSeeked = () => {
		target.isSeeking = false;
		target.wake();
		// A source seek at a contiguous cut must not reset the camera springs.
		if (!preserveCameraAcrossCut || !target.isPlaying) target.snapPausedFrame = true;
		preserveCameraAcrossCut = false;
		// The sought frame is ready now; compose it in this task instead of
		// waiting up to a display frame for the next ticker tick.
		if (!target.isPlaying) target.composeNow();
	};
	const handleSeeking = () => {
		target.isSeeking = true;
		target.wake();
		if (!preserveCameraAcrossCut) target.snapPausedFrame = true;
	};
	video.addEventListener("seeked", handleSeeked);
	video.addEventListener("seeking", handleSeeking);
	target.wake();

	return () => {
		video.removeEventListener("seeked", handleSeeked);
		video.removeEventListener("seeking", handleSeeking);
		transport.dispose();
		target.transport = null;
	};
}
