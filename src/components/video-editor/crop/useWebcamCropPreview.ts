import { useCallback, useEffect, useRef, useState } from "react";
import {
	getWebcamMediaTargetTimeSeconds,
	isWebcamMediaSynchronized,
} from "@/lib/scene/webcam/webcamSync";

export interface PreviewFrame {
	src: string | null;
	width: number;
	height: number;
}

/**
 * Where the webcam preview should be for the editor's time. Before the webcam starts it shows
 * its first frame (a seek to 0 may not decode one).
 */
function webcamPreviewMediaTargetTime(
	video: HTMLVideoElement,
	currentTime: number,
	timeOffsetMs: number | null,
): number {
	const webcamDuration = Number.isFinite(video.duration) ? video.duration : null;
	const targetTime = getWebcamMediaTargetTimeSeconds({
		currentTime,
		webcamDuration,
		timeOffsetMs,
	});
	const hasDuration = webcamDuration !== null && webcamDuration > 0;
	return targetTime <= 0 && hasDuration ? Math.min(1 / 60, webcamDuration) : targetTime;
}

function isPreviewAt(video: HTMLVideoElement, targetTime: number): boolean {
	return isWebcamMediaSynchronized({
		currentTime: video.currentTime,
		targetTime,
		readyState: video.readyState,
		isSeeking: video.seeking,
	});
}

/** Ignores browsers that reject seeks while metadata is settling. */
function trySeekPreview(video: HTMLVideoElement, targetTime: number): void {
	try {
		video.currentTime = targetTime;
	} catch {
		/* The next media-ready event retries once the source accepts seeks. */
	}
}

function seekPreviewWhenReady(video: HTMLVideoElement, targetTime: number): void {
	if (
		video.readyState >= HTMLMediaElement.HAVE_METADATA &&
		!video.seeking &&
		Math.abs(video.currentTime - targetTime) > 0.01
	) {
		trySeekPreview(video, targetTime);
	}
}

function frameAspectRatio(frame: PreviewFrame | null): number {
	return frame && frame.width > 0 && frame.height > 0 ? frame.width / frame.height : 1;
}

interface WebcamCropPreviewOptions {
	previewSrc: string | null;
	previewCurrentTime: number;
	previewPlaying: boolean;
	previewTimeOffsetMs: number | null;
}

/**
 * Keeps the crop control's webcam video on the editor's time (playing along or paused), and
 * reports its frame size once the current source has decoded one. The video stays hidden until
 * a new source shows the right frame.
 */
export function useWebcamCropPreview({
	previewSrc,
	previewCurrentTime,
	previewPlaying,
	previewTimeOffsetMs,
}: WebcamCropPreviewOptions) {
	const previewVideoRef = useRef<HTMLVideoElement | null>(null);
	const [previewFrame, setPreviewFrame] = useState<PreviewFrame | null>(null);
	const synchronizedPreviewSrcRef = useRef<string | null>(null);
	const [synchronizedPreviewSrc, setSynchronizedPreviewSrc] = useState<string | null>(null);
	const previewSynchronized = previewSrc !== null && synchronizedPreviewSrc === previewSrc;
	const hasPreviewFrame = previewSrc !== null && previewFrame?.src === previewSrc;

	const syncPreviewMedia = useCallback(() => {
		const video = previewVideoRef.current;
		if (!video || !previewSrc) {
			return;
		}

		const mediaTargetTime = webcamPreviewMediaTargetTime(
			video,
			previewCurrentTime,
			previewTimeOffsetMs,
		);

		if (synchronizedPreviewSrcRef.current !== previewSrc) {
			if (!isPreviewAt(video, mediaTargetTime)) {
				// Hidden until the new source shows the right frame.
				video.pause();
				seekPreviewWhenReady(video, mediaTargetTime);
				return;
			}
			synchronizedPreviewSrcRef.current = previewSrc;
			setSynchronizedPreviewSrc(previewSrc);
		}
		const driftThreshold = previewPlaying ? 0.35 : 0.01;

		if (Math.abs(video.currentTime - mediaTargetTime) > driftThreshold) {
			trySeekPreview(video, mediaTargetTime);
		}

		if (previewPlaying) {
			// Older media stacks return no promise from play().
			Promise.resolve(video.play()).catch(() => undefined);
		} else {
			video.pause();
		}
	}, [previewCurrentTime, previewPlaying, previewSrc, previewTimeOffsetMs]);

	const handlePreviewFrameReady = useCallback(() => {
		const video = previewVideoRef.current;
		if (video && video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
			setPreviewFrame({
				src: previewSrc,
				width: video.videoWidth,
				height: video.videoHeight,
			});
		}
		syncPreviewMedia();
	}, [previewSrc, syncPreviewMedia]);

	useEffect(() => {
		syncPreviewMedia();
	}, [syncPreviewMedia]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: The source identity intentionally resets cached synchronization state.
	useEffect(() => {
		synchronizedPreviewSrcRef.current = null;
		setSynchronizedPreviewSrc(null);
		setPreviewFrame(null);
	}, [previewSrc]);

	return {
		previewVideoRef,
		previewFrame,
		hasPreviewFrame,
		previewSynchronized,
		previewAspectRatio: hasPreviewFrame ? frameAspectRatio(previewFrame) : 1,
		handlePreviewFrameReady,
	};
}
