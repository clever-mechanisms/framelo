import type React from "react";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { enablePitchPreservingPlayback } from "@/lib/mediaTiming";
import {
	createWebcamBubbleBox,
	getWebcamBubbleHeightPercent,
} from "@/lib/scene/compositor/webcamBubble";
import { type ClipRegion, findClipAtTimelineTime } from "@/lib/scene/model/clips";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import { getWebcamCropSourceRect } from "@/lib/scene/webcam/webcamOverlay";
import {
	getWebcamMediaTargetTimeSeconds,
	isWebcamMediaSynchronized,
	isWebcamVisibleAtSourceTime,
	shouldSeekWebcamMedia,
} from "@/lib/scene/webcam/webcamSync";
import type { PreviewSceneEngine } from "./PreviewSceneEngine";
import { supportsPreviewPlaybackRate } from "./playbackRate";
import {
	getWebcamMediaSeekTime,
	playMedia,
	seekUnsyncedWebcam,
	trySeekMedia,
} from "./previewMedia";
import {
	applyWebcamBubbleStyles,
	createWebcamBubbleLayoutMemo,
	createWebcamBubbleStyleCache,
	hideWebcamBubble,
	layoutWebcamBubbleOnChange,
} from "./webcamBubbleStyle";

// The webcam bubble of the editor preview: its layout over the stage (redone every
// composed frame) and its video kept in sync with the source video.

type VideoDimensions = { width: number; height: number };

/** The webcam video drawn into the bubble: the crop, covering the bubble's aspect. */
function getWebcamCropContentStyle(
	cropRegion: WebcamSettings["cropRegion"],
	webcamWidth: number,
	webcamHeight: number,
	dimensions: VideoDimensions | null,
): React.CSSProperties {
	if (!dimensions) {
		return { opacity: 0 };
	}

	const { sx, sy, sw, sh } = getWebcamCropSourceRect(
		cropRegion,
		dimensions.width,
		dimensions.height,
	);
	const targetAspect = Math.max(0.01, webcamWidth) / Math.max(0.01, webcamHeight);
	const coverScale = Math.max(targetAspect / sw, 1 / sh);
	const drawWidth = dimensions.width * coverScale;
	const drawHeight = dimensions.height * coverScale;
	const drawX = (targetAspect - sw * coverScale) / 2 - sx * coverScale;
	const drawY = (1 - sh * coverScale) / 2 - sy * coverScale;

	return {
		left: `${(drawX / targetAspect) * 100}%`,
		top: `${drawY * 100}%`,
		width: `${(drawWidth / targetAspect) * 100}%`,
		height: `${drawHeight * 100}%`,
		maxWidth: "none",
		willChange: "left, top, width, height",
	};
}

/** The bubble elements and the layout pass the ticker runs every frame. */
export function usePreviewWebcamLayout(
	engine: PreviewSceneEngine,
	webcam: WebcamSettings,
	webcamVideoPath: string | null | undefined,
	overlayRef: RefObject<HTMLDivElement | null>,
) {
	const bubbleRef = useRef<HTMLDivElement | null>(null);
	const bubbleInnerRef = useRef<HTMLDivElement | null>(null);
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const [dimensions, setDimensions] = useState<VideoDimensions | null>(null);
	const webcamEnabled = webcam.enabled;
	const webcamShadow = webcam.shadow;
	const webcamCropRegion = webcam.cropRegion;
	const webcamWidth = webcam.width;
	const webcamHeight = getWebcamBubbleHeightPercent(
		webcam,
		dimensions?.width,
		dimensions?.height,
	);
	const [bubbleBox] = useState(createWebcamBubbleBox);
	const [layoutMemo] = useState(createWebcamBubbleLayoutMemo);
	const [styleCache] = useState(createWebcamBubbleStyleCache);
	const contentStyle = useMemo(
		() => getWebcamCropContentStyle(webcamCropRegion, webcamWidth, webcamHeight, dimensions),
		[webcamCropRegion, webcamHeight, dimensions, webcamWidth],
	);

	const applyWebcamBubbleLayout = useCallback(
		(zoomScale: number) => {
			const bubble = bubbleRef.current;
			const bubbleInner = bubbleInnerRef.current;
			const overlay = overlayRef.current;
			if (
				!bubble ||
				!bubbleInner ||
				!overlay ||
				!webcamEnabled ||
				!webcamVideoPath ||
				!isWebcamVisibleAtSourceTime(webcam, engine.sourceTimeMs / 1000)
			) {
				if (bubble) hideWebcamBubble(bubble);
				return;
			}
			const box = layoutWebcamBubbleOnChange(
				webcam,
				webcamHeight,
				overlay.clientWidth,
				overlay.clientHeight,
				zoomScale,
				bubbleBox,
				layoutMemo,
			);
			applyWebcamBubbleStyles(bubble, bubbleInner, box, webcamShadow, styleCache);
		},
		[
			engine,
			overlayRef,
			webcam,
			bubbleBox,
			layoutMemo,
			styleCache,
			webcamEnabled,
			webcamShadow,
			webcamHeight,
			webcamVideoPath,
		],
	);

	return {
		bubbleRef,
		bubbleInnerRef,
		videoRef,
		dimensions,
		setDimensions,
		contentStyle,
		applyWebcamBubbleLayout,
	};
}

/** Seeks and plays the webcam video along the source video's clip timeline. */
export function usePreviewWebcamSync(
	engine: PreviewSceneEngine,
	{
		webcam,
		webcamVideoPath,
		webcamLayout,
		ready,
		timelineTime,
		clipRegions,
		isPlaying,
	}: {
		webcam: WebcamSettings;
		webcamVideoPath: string | null | undefined;
		webcamLayout: ReturnType<typeof usePreviewWebcamLayout>;
		/** The renderer and the source video are ready. */
		ready: boolean;
		timelineTime: number;
		clipRegions: ClipRegion[];
		isPlaying: boolean;
	},
) {
	const { videoRef, dimensions, setDimensions, applyWebcamBubbleLayout } = webcamLayout;
	const synchronizedPathRef = useRef<string | null>(null);
	const [synchronizedPath, setSynchronizedPath] = useState<string | null>(null);
	const lastSyncTimeRef = useRef<number | null>(null);
	const webcamEnabled = webcam.enabled;
	const webcamTimeOffsetMs = webcam.timeOffsetMs;

	useEffect(() => {
		if (!ready) return;
		applyWebcamBubbleLayout(engine.compositor?.camera.appliedScale || 1);
	}, [engine, applyWebcamBubbleLayout, ready]);

	const syncWebcamMedia = useCallback(() => {
		const webcamVideo = videoRef.current;
		if (!webcamVideo || !webcamEnabled || !webcamVideoPath) {
			return;
		}

		const webcamDuration = Number.isFinite(webcamVideo.duration) ? webcamVideo.duration : null;
		const targetTime = getWebcamMediaTargetTimeSeconds({
			currentTime: engine.sourceTimeMs / 1000,
			webcamDuration,
			timeOffsetMs: webcamTimeOffsetMs,
		});
		const mediaTargetTime = getWebcamMediaSeekTime(targetTime, webcamDuration);

		if (synchronizedPathRef.current !== webcamVideoPath) {
			if (
				!isWebcamMediaSynchronized({
					currentTime: webcamVideo.currentTime,
					targetTime: mediaTargetTime,
					readyState: webcamVideo.readyState,
					isSeeking: webcamVideo.seeking,
				})
			) {
				webcamVideo.pause();
				seekUnsyncedWebcam(webcamVideo, mediaTargetTime);
				return;
			}
			synchronizedPathRef.current = webcamVideoPath;
			setSynchronizedPath(webcamVideoPath);
			lastSyncTimeRef.current = targetTime;
		}

		const targetPlaybackRate =
			findClipAtTimelineTime(timelineTime * 1000, clipRegions)?.speed ?? 1;
		if (!supportsPreviewPlaybackRate(targetPlaybackRate)) {
			webcamVideo.pause();
			return;
		}
		enablePitchPreservingPlayback(webcamVideo);
		if (Math.abs(webcamVideo.playbackRate - targetPlaybackRate) > 0.001) {
			webcamVideo.playbackRate = targetPlaybackRate;
		}

		if (
			shouldSeekWebcamMedia({
				desiredTime: mediaTargetTime,
				isPlaying,
				isSeeking: webcamVideo.seeking,
				previousTimelineTime: lastSyncTimeRef.current,
				timelineTime: targetTime,
				webcamCurrentTime: webcamVideo.currentTime,
				playbackRate: targetPlaybackRate,
			})
		) {
			trySeekMedia(webcamVideo, mediaTargetTime);
		}

		if (isPlaying) {
			playMedia(webcamVideo);
		} else {
			webcamVideo.pause();
		}

		lastSyncTimeRef.current = targetTime;
	}, [
		engine,
		videoRef,
		timelineTime,
		clipRegions,
		isPlaying,
		webcamEnabled,
		webcamTimeOffsetMs,
		webcamVideoPath,
	]);

	const handleMediaReady = useCallback(
		(event: React.SyntheticEvent<HTMLVideoElement>) => {
			const video = event.currentTarget;
			if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
				setDimensions({
					width: video.videoWidth,
					height: video.videoHeight,
				});
			}
			syncWebcamMedia();
		},
		[setDimensions, syncWebcamMedia],
	);

	useEffect(() => {
		syncWebcamMedia();
	}, [syncWebcamMedia]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: The media path intentionally triggers source-specific state reset.
	useEffect(() => {
		synchronizedPathRef.current = null;
		setSynchronizedPath(null);
		setDimensions(null);
		lastSyncTimeRef.current = null;
	}, [webcamVideoPath]);

	const synchronized = Boolean(webcamVideoPath) && synchronizedPath === webcamVideoPath;
	return {
		/** The webcam media has dimensions and is synchronized with the source video. */
		mediaReady: dimensions !== null && synchronized,
		handleMediaReady,
	};
}
