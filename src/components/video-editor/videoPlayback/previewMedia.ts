import type { CropRegion } from "@/lib/scene/model/framing";

// Media element helpers of the editor preview (source, webcam and wallpaper videos).

/** Why the preview source video failed to load, for the error message. */
export function describeVideoLoadError(mediaError: MediaError | null): string {
	const code = mediaError?.code;
	switch (code) {
		case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
			return "format not supported";
		case MediaError.MEDIA_ERR_NETWORK:
			return "network error";
		case MediaError.MEDIA_ERR_DECODE:
			return "decode error";
		default:
			return mediaError?.message || `code ${code ?? "unknown"}`;
	}
}

/** Plays `media`, ignoring a rejected play request. */
export function playMedia(media: HTMLMediaElement) {
	media.play().catch(() => undefined);
}

/** Seeks `media`; a source that does not accept seeks yet is retried by the next sync. */
export function trySeekMedia(media: HTMLMediaElement, timeSeconds: number) {
	try {
		media.currentTime = timeSeconds;
	} catch {
		// no-op
	}
}

/**
 * Source time the webcam seeks to: a tiny offset past zero, so a seek to the start
 * still decodes a frame.
 */
export function getWebcamMediaSeekTime(targetTime: number, webcamDuration: number | null) {
	if (targetTime <= 0 && webcamDuration !== null && webcamDuration > 0) {
		return Math.min(1 / 60, webcamDuration);
	}
	return targetTime;
}

/** Seeks a not yet synchronized webcam toward `mediaTargetTime` once it accepts seeks. */
export function seekUnsyncedWebcam(webcamVideo: HTMLVideoElement, mediaTargetTime: number) {
	if (
		webcamVideo.readyState >= HTMLMediaElement.HAVE_METADATA &&
		!webcamVideo.seeking &&
		Math.abs(webcamVideo.currentTime - mediaTargetTime) > 0.01
	) {
		try {
			webcamVideo.currentTime = mediaTargetTime;
		} catch {
			// The next media-ready event retries once the source accepts seeks.
		}
	}
}

/** Width over height of the cropped source video (16:9 before its size is known). */
function getEffectiveNativeAspectRatio(
	dimensions: { width: number; height: number } | null | undefined,
	cropRegion?: CropRegion,
): number {
	if (!dimensions || dimensions.height <= 0 || dimensions.width <= 0) {
		return 16 / 9;
	}

	const cropWidth = cropRegion?.width ?? 1;
	const cropHeight = cropRegion?.height ?? 1;
	const effectiveWidth = dimensions.width * cropWidth;
	const effectiveHeight = dimensions.height * cropHeight;

	if (effectiveWidth <= 0 || effectiveHeight <= 0) {
		return dimensions.width / dimensions.height;
	}

	return effectiveWidth / effectiveHeight;
}

/**
 * Aspect ratio of the cropped source video: from the size locked at the first layout,
 * else from the element, else 16:9.
 */
export function getSourceAspectRatio(
	lockedDimensions: { width: number; height: number } | null,
	video: HTMLVideoElement | null,
	cropRegion?: CropRegion,
): number {
	if (lockedDimensions) {
		return getEffectiveNativeAspectRatio(lockedDimensions, cropRegion);
	}
	if (video && video.videoHeight > 0 && video.videoWidth > 0) {
		return getEffectiveNativeAspectRatio(
			{
				width: video.videoWidth,
				height: video.videoHeight,
			},
			cropRegion,
		);
	}
	return 16 / 9;
}
