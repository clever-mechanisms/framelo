import { useEffect, useRef, useState } from "react";
import {
	clampMediaTimeToDuration,
	enablePitchPreservingPlayback,
	getMediaSyncPlaybackRate,
} from "@/lib/mediaTiming";
import { type ResolvedWallpaper, resolvePreviewWallpaper } from "@/lib/scene/compositor/wallpaper";
import { playMedia, trySeekMedia } from "./previewMedia";

// The preview wallpaper: resolved for the DOM background layer, and a video wallpaper
// looped along the output timeline.

type Wallpaper = Parameters<typeof resolvePreviewWallpaper>[0];

/** Keeps a video wallpaper on the output timeline (looping), including empty clip gaps. */
function syncBackgroundVideo(
	bgVideo: HTMLVideoElement,
	timelineTime: number,
	isPlaying: boolean,
	previousTimelineTime: number | null,
) {
	const videoDuration =
		Number.isFinite(bgVideo.duration) && bgVideo.duration > 0 ? bgVideo.duration : null;
	const targetTime = videoDuration
		? timelineTime % videoDuration
		: clampMediaTimeToDuration(timelineTime, videoDuration);

	enablePitchPreservingPlayback(bgVideo);
	const syncedPlaybackRate = getMediaSyncPlaybackRate({
		basePlaybackRate: 1,
		currentTime: bgVideo.currentTime,
		targetTime,
		toleranceSeconds: 0.02,
		correctionWindowSeconds: 1.5,
		maxAdjustment: 0.12,
	});
	if (Math.abs(bgVideo.playbackRate - syncedPlaybackRate) > 0.001) {
		bgVideo.playbackRate = syncedPlaybackRate;
	}

	const timelineJumped =
		previousTimelineTime === null || Math.abs(timelineTime - previousTimelineTime) > 0.25;
	const driftThreshold = isPlaying ? 0.35 : 0.01;
	if (timelineJumped || Math.abs(bgVideo.currentTime - targetTime) > driftThreshold) {
		trySeekMedia(bgVideo, targetTime);
	}

	if (isPlaying) {
		playMedia(bgVideo);
	} else {
		bgVideo.pause();
	}
}

export function usePreviewBackground(
	wallpaper: Wallpaper,
	timelineTime: number,
	isPlaying: boolean,
) {
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const lastSyncTimeRef = useRef<number | null>(null);

	useEffect(() => {
		const bgVideo = videoRef.current;
		if (bgVideo) {
			if (isPlaying) {
				bgVideo.play().catch(() => undefined);
			} else {
				bgVideo.pause();
			}
		}
	}, [isPlaying]);

	// Backgrounds run on the output timeline, including empty clip intervals.
	useEffect(() => {
		const bgVideo = videoRef.current;
		if (!bgVideo) return;
		syncBackgroundVideo(bgVideo, timelineTime, isPlaying, lastSyncTimeRef.current);
		lastSyncTimeRef.current = timelineTime;
	}, [timelineTime, isPlaying]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: The wallpaper identity intentionally resets media synchronization.
	useEffect(() => {
		lastSyncTimeRef.current = null;
	}, [wallpaper]);

	const [previewWallpaper, setPreviewWallpaper] = useState<ResolvedWallpaper | null>(null);
	useEffect(() => {
		let mounted = true;
		void resolvePreviewWallpaper(wallpaper).then((resolved) => {
			if (mounted) setPreviewWallpaper(resolved);
		});
		return () => {
			mounted = false;
		};
	}, [wallpaper]);

	return {
		videoRef,
		wallpaperUrl: previewWallpaper?.url ?? null,
		wallpaperKind: previewWallpaper?.kind ?? "image",
	};
}
