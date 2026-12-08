import type React from "react";
import { getLocalMediaCrossOrigin } from "@/lib/localMediaUrl";
import { clampMediaTimeToDuration } from "@/lib/mediaTiming";
import type { PreviewSceneEngine } from "./PreviewSceneEngine";
import { describeVideoLoadError } from "./previewMedia";

/**
 * The source video the Pixi scene samples. Kept off-screen instead of display:none so
 * the browser continues producing presented frames for Pixi and preview sync.
 */
export function PreviewSourceVideo({
	engine,
	videoPath,
	videoRef,
	visibility,
	sourceTime,
	onWake,
	onDurationChange,
	onError,
}: {
	engine: PreviewSceneEngine;
	videoPath: string;
	videoRef: (video: HTMLVideoElement | null) => void;
	visibility: "hidden" | "visible";
	/** Source time in seconds. */
	sourceTime: number;
	onWake: () => void;
	onDurationChange: (duration: number) => void;
	onError: (error: string) => void;
}) {
	const handleLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement, Event>) => {
		const video = e.currentTarget;
		onDurationChange(video.duration);

		const targetTime = clampMediaTimeToDuration(
			sourceTime,
			Number.isFinite(video.duration) ? video.duration : null,
		);
		if (Math.abs(video.currentTime - targetTime) > 1e-8) video.currentTime = targetTime;
		video.pause();
		engine.sourceTimeMs = targetTime * 1000;
	};

	return (
		<video
			ref={videoRef}
			crossOrigin={getLocalMediaCrossOrigin(videoPath)}
			src={videoPath}
			className="pointer-events-none absolute left-0 top-0 h-px w-px opacity-0"
			style={{ visibility }}
			preload="auto"
			playsInline
			aria-hidden="true"
			onLoadedMetadata={handleLoadedMetadata}
			onLoadedData={onWake}
			onCanPlay={onWake}
			onSeeked={onWake}
			onDurationChange={(e) => {
				onDurationChange(e.currentTarget.duration);
			}}
			onError={(e) => {
				const detail = describeVideoLoadError(e.currentTarget.error);
				console.error("[VideoPlayback] Video load error:", detail, "src:", videoPath);
				onError(`Failed to load video (${detail})`);
			}}
		/>
	);
}
