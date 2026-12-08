import { type RefObject, useCallback, useMemo } from "react";
import type { TimelineEditorHandle } from "../timeline/TimelineEditor";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

interface UseEditorPlaybackControlsParams {
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	timelineRef: RefObject<TimelineEditorHandle | null>;
	timelineDuration: number;
}

export function useEditorPlaybackControls({
	videoPlaybackRef,
	timelineRef,
	timelineDuration,
}: UseEditorPlaybackControlsParams) {
	const getActivePlayback = useCallback(() => videoPlaybackRef.current, [videoPlaybackRef]);

	const startPlayback = useCallback(() => {
		const playback = getActivePlayback();
		if (!playback?.video) return;

		playback.play().catch((error) => console.error("Video play failed:", error));
	}, [getActivePlayback]);

	const togglePlayPause = useCallback(() => {
		const playback = getActivePlayback();
		const video = playback?.video;
		if (!playback || !video) return;

		if (playback.isPlaying) playback.pause();
		else startPlayback();
	}, [getActivePlayback, startPlayback]);

	const handleSeek = useCallback(
		(time: number, options: { pause?: boolean } = {}) => {
			const playback = getActivePlayback();
			const video = playback?.video;
			if (!video) return;

			if (options.pause) playback.pause();
			playback.seekTimeline(time);
		},
		[getActivePlayback],
	);

	const handleTimelineSeek = useCallback(
		(time: number) => handleSeek(time, { pause: true }),
		[handleSeek],
	);

	const handlePreviewSkipBack = useCallback(() => {
		const timelinePlayheadTime = editorPlayheadStore.getTime();
		const currentMs = timelinePlayheadTime * 1000;
		const keyframes = timelineRef.current?.keyframes ?? [];
		const previous = [...keyframes]
			.reverse()
			.find((keyframe) => keyframe.time < currentMs - 50);
		handleSeek(previous ? previous.time / 1000 : Math.max(0, timelinePlayheadTime - 5));
	}, [handleSeek, timelineRef]);

	const handlePreviewSkipForward = useCallback(() => {
		const timelinePlayheadTime = editorPlayheadStore.getTime();
		const currentMs = timelinePlayheadTime * 1000;
		const keyframes = timelineRef.current?.keyframes ?? [];
		const next = keyframes.find((keyframe) => keyframe.time > currentMs + 50);
		handleSeek(next ? next.time / 1000 : Math.min(timelineDuration, timelinePlayheadTime + 5));
	}, [handleSeek, timelineDuration, timelineRef]);

	return useMemo(
		() => ({
			startPlayback,
			togglePlayPause,
			handleSeek,
			handleTimelineSeek,
			handlePreviewSkipBack,
			handlePreviewSkipForward,
		}),
		[
			startPlayback,
			togglePlayPause,
			handleSeek,
			handleTimelineSeek,
			handlePreviewSkipBack,
			handlePreviewSkipForward,
		],
	);
}
