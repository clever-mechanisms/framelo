type VideoFrameCallbackVideo = HTMLVideoElement & {
	requestVideoFrameCallback?: (
		callback: (now: DOMHighResTimeStamp, metadata: VideoFrameCallbackMetadata) => void,
	) => number;
	cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Seeks `video` to `targetTime` and resolves once that frame is presented (next animation or
 * video frame after the seek), on error, or after 50 ms.
 */
export function seekVideoToPresentedFrame(
	video: HTMLVideoElement,
	targetTime: number,
): Promise<void> {
	return new Promise<void>((resolve) => {
		let settled = false;
		let fallbackTimeout: number | null = null;
		let animationFrameRequestId: number | null = null;
		let videoFrameRequestId: number | null = null;

		const finish = () => {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			resolve();
		};

		const waitForPresentedFrame = () => {
			const requestVideoFrameCallback = (video as VideoFrameCallbackVideo)
				.requestVideoFrameCallback;

			animationFrameRequestId = requestAnimationFrame(() => {
				animationFrameRequestId = null;
				finish();
			});

			if (typeof requestVideoFrameCallback === "function") {
				videoFrameRequestId = requestVideoFrameCallback.call(video, () => {
					videoFrameRequestId = null;
					finish();
				});
			}
		};

		const handleMediaReady = () => {
			if (
				!video.seeking &&
				Math.abs(video.currentTime - targetTime) <= 0.01 &&
				video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
			) {
				waitForPresentedFrame();
			}
		};

		const cleanup = () => {
			video.removeEventListener("seeked", waitForPresentedFrame);
			video.removeEventListener("loadeddata", handleMediaReady);
			video.removeEventListener("canplay", handleMediaReady);
			video.removeEventListener("error", finish);
			if (animationFrameRequestId !== null) {
				cancelAnimationFrame(animationFrameRequestId);
				animationFrameRequestId = null;
			}
			const cancelVideoFrameCallback = (video as VideoFrameCallbackVideo)
				.cancelVideoFrameCallback;
			if (videoFrameRequestId !== null && typeof cancelVideoFrameCallback === "function") {
				cancelVideoFrameCallback.call(video, videoFrameRequestId);
				videoFrameRequestId = null;
			}
			if (fallbackTimeout !== null) {
				window.clearTimeout(fallbackTimeout);
			}
		};

		video.addEventListener("seeked", waitForPresentedFrame, {
			once: true,
		});
		video.addEventListener("loadeddata", handleMediaReady, {
			once: true,
		});
		video.addEventListener("canplay", handleMediaReady, { once: true });
		video.addEventListener("error", finish, { once: true });

		fallbackTimeout = window.setTimeout(() => {
			finish();
		}, 50);

		try {
			video.currentTime = targetTime;
		} catch {
			finish();
			return;
		}

		if (
			!video.seeking &&
			Math.abs(video.currentTime - targetTime) <= 0.001 &&
			video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
		) {
			waitForPresentedFrame();
		}
	});
}

/** Stops `video` and drops its source; teardown errors are ignored. */
export function releaseMediaElement(video: HTMLVideoElement): void {
	try {
		video.pause();
		video.src = "";
		video.load();
	} catch {
		// Ignore media element teardown errors during export.
	}
}
