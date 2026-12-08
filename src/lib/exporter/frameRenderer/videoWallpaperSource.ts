import { getLocalMediaCrossOrigin } from "@/lib/localMediaUrl";
import { getEffectiveVideoStreamDurationSeconds } from "@/lib/mediaTiming";
import { ForwardFrameSource } from "../forwardFrameSource";
import { resolveMediaElementSource } from "../localMediaSource";
import { releaseMediaElement, seekVideoToPresentedFrame } from "./mediaElementSync";
import type { VideoFrameStager } from "./videoFrameStaging";

const BACKGROUND_MEDIA_ELEMENT_READY_TIMEOUT_MS = 5_000;

/** `timeSec` wrapped into a loop of `durationSec` (also for negative times). */
function wrapLoopTime(timeSec: number, durationSec: number): number {
	return ((timeSec % durationSec) + durationSec) % durationSec;
}

/** Shows wallpaper frames: a staged decoded frame, or the media element itself. */
export interface WallpaperFramePresenter {
	presentWallpaperFrame(
		source: CanvasImageSource | VideoFrame,
		sourceWidth: number,
		sourceHeight: number,
	): Promise<void>;
}

/** Resolves once `video` has a current frame (true), errors or times out (false). */
function waitForWallpaperVideoReady(video: HTMLVideoElement): Promise<boolean> {
	return new Promise<boolean>((resolve) => {
		let settled = false;
		let timeoutId: ReturnType<typeof setTimeout> | null = null;

		function cleanup() {
			if (timeoutId !== null) {
				clearTimeout(timeoutId);
			}
			video.removeEventListener("loadeddata", onReady);
			video.removeEventListener("canplay", onReady);
			video.removeEventListener("error", onError);
		}

		function settle(value: boolean) {
			if (settled) {
				return;
			}
			settled = true;
			cleanup();
			resolve(value);
		}
		function onReady() {
			if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
				return;
			}
			settle(true);
		}
		function onError() {
			settle(false);
		}

		video.addEventListener("loadeddata", onReady);
		video.addEventListener("canplay", onReady);
		video.addEventListener("error", onError);
		timeoutId = setTimeout(() => {
			console.warn(
				`[FrameRenderer] Video wallpaper media element fallback did not become ready within ${BACKGROUND_MEDIA_ELEMENT_READY_TIMEOUT_MS}ms`,
			);
			settle(false);
		}, BACKGROUND_MEDIA_ELEMENT_READY_TIMEOUT_MS);
		onReady();
	});
}

/**
 * A looping video wallpaper during export: decoded forward with a frame source, or synced
 * through a media element when the decoder is unavailable or fails.
 */
export class VideoWallpaperSource {
	private forwardFrameSource: ForwardFrameSource | null = null;
	private forwardFrameSourceUrl: string | null = null;
	private forwardFrameDurationSec: number | null = null;
	private decodedFrame: VideoFrame | null = null;
	private videoElement: HTMLVideoElement | null = null;
	private seekPromise: Promise<void> | null = null;
	private revokeSource: (() => void) | null = null;
	private lastSyncedLoopTimeSec: number | null = null;

	constructor(
		private readonly presenter: WallpaperFramePresenter,
		private readonly stager: VideoFrameStager,
	) {}

	/** Whether a decoder or media element is ready to sync. */
	get isActive(): boolean {
		return Boolean(this.forwardFrameSource || this.videoElement);
	}

	/** Opens `videoSrc` with the decoder, else its media element; false when neither loads. */
	async open(videoSrc: string, label: string): Promise<boolean> {
		try {
			const frameSource = new ForwardFrameSource();
			const metadata = await frameSource.initialize(videoSrc);
			this.forwardFrameSource = frameSource;
			this.forwardFrameSourceUrl = videoSrc;
			this.forwardFrameDurationSec = getEffectiveVideoStreamDurationSeconds({
				duration: metadata?.duration,
				streamDuration: metadata?.streamDuration,
			});
			this.videoElement = null;
			this.seekPromise = null;
			this.lastSyncedLoopTimeSec = null;
			return true;
		} catch (error) {
			console.warn(
				"[FrameRenderer] Decoder-backed video wallpaper unavailable during export; falling back to media element sync:",
				error,
			);
		}

		return this.loadMediaElementSource(videoSrc, label);
	}

	/** Shows the wallpaper frame for `timeSeconds` on the timeline (looped). */
	sync(timeSeconds: number): Promise<void> {
		if (this.forwardFrameSource) {
			return this.syncForwardFrame(timeSeconds);
		}
		return this.syncVideoElement(timeSeconds);
	}

	/** Stops the decoder and the media element and closes the held frame. */
	dispose(): void {
		this.forwardFrameSource?.cancel();
		void this.forwardFrameSource?.destroy();
		this.forwardFrameSource = null;
		this.forwardFrameSourceUrl = null;
		this.forwardFrameDurationSec = null;
		this.closeDecodedFrame();
		this.revokeSource?.();
		this.revokeSource = null;
		this.lastSyncedLoopTimeSec = null;

		if (this.videoElement) {
			releaseMediaElement(this.videoElement);
			this.videoElement = null;
		}
	}

	private async syncForwardFrame(timeSeconds: number): Promise<void> {
		if (!this.forwardFrameSource) {
			return;
		}
		const duration = this.forwardFrameDurationSec;
		const shouldLoop = Number.isFinite(duration) && (duration ?? 0) > 0;
		const normalizedTargetTime = shouldLoop
			? wrapLoopTime(timeSeconds, duration!)
			: Math.max(0, timeSeconds);

		if (
			shouldLoop &&
			this.lastSyncedLoopTimeSec !== null &&
			normalizedTargetTime + 0.001 < this.lastSyncedLoopTimeSec
		) {
			await this.restartLoopingSource();
		}

		let decodedFrame: VideoFrame | null = null;
		try {
			decodedFrame = await this.forwardFrameSource.getFrameAtTime(normalizedTargetTime);
		} catch (error) {
			console.warn(
				"[FrameRenderer] Decoder-backed video wallpaper failed during export; falling back to media element sync:",
				error,
			);
			await this.fallBackToMediaElement(timeSeconds);
			return;
		}
		const resolvedDecodedDuration = this.forwardFrameSource.getResolvedDurationSec();
		if (
			shouldLoop &&
			this.forwardFrameSource.hasReachedEndOfStream() &&
			Number.isFinite(resolvedDecodedDuration) &&
			(resolvedDecodedDuration ?? 0) > 0 &&
			normalizedTargetTime > (resolvedDecodedDuration ?? 0) + 0.001
		) {
			await this.wrapAtDecodedEnd(timeSeconds, decodedFrame, resolvedDecodedDuration);
			return;
		}
		this.closeDecodedFrame();
		this.decodedFrame = decodedFrame;
		if (decodedFrame) {
			await this.showVideoFrame(decodedFrame, normalizedTargetTime);
		}
	}

	private async restartForwardFrameSource(): Promise<void> {
		const sourceUrl = this.forwardFrameSourceUrl;
		if (!sourceUrl) {
			return;
		}

		const nextSource = new ForwardFrameSource();
		const metadata = await nextSource.initialize(sourceUrl);
		const previousSource = this.forwardFrameSource;

		this.forwardFrameSource = nextSource;
		const effectiveDuration = getEffectiveVideoStreamDurationSeconds({
			duration: metadata?.duration,
			streamDuration: metadata?.streamDuration,
		});
		this.forwardFrameDurationSec =
			Number.isFinite(effectiveDuration) && effectiveDuration > 0 ? effectiveDuration : null;
		this.lastSyncedLoopTimeSec = null;

		previousSource?.cancel();
		void previousSource?.destroy();
	}

	private async restartLoopingSource(): Promise<void> {
		try {
			await this.restartForwardFrameSource();
		} catch (error) {
			console.warn(
				"[FrameRenderer] Unable to restart looping video wallpaper decoder during export:",
				error,
			);
		}
	}

	/** Switches the wallpaper to its media element and syncs again when that loaded. */
	private async fallBackToMediaElement(timeSeconds: number): Promise<void> {
		if (await this.replaceForwardFrameSourceWithMediaElement()) {
			await this.sync(timeSeconds);
		}
	}

	/** A looping wallpaper ran past its decoded end: restart the decoder and show the wrapped time. */
	private async wrapAtDecodedEnd(
		timeSeconds: number,
		decodedFrame: VideoFrame | null,
		resolvedDecodedDuration: number | null,
	): Promise<void> {
		this.forwardFrameDurationSec = resolvedDecodedDuration ?? null;
		this.closeDecodedFrame();
		decodedFrame?.close();
		try {
			await this.restartForwardFrameSource();
			const normalizedTargetTime = wrapLoopTime(timeSeconds, resolvedDecodedDuration!);
			const restartedFrame =
				await this.forwardFrameSource!.getFrameAtTime(normalizedTargetTime);
			this.decodedFrame = restartedFrame;
			if (restartedFrame) {
				await this.showVideoFrame(restartedFrame, normalizedTargetTime);
			}
		} catch (error) {
			console.warn(
				"[FrameRenderer] Unable to wrap looping video wallpaper at decoded EOF during export:",
				error,
			);
			await this.fallBackToMediaElement(timeSeconds);
		}
	}

	/** Shows a decoded wallpaper frame for `loopTimeSec`. */
	private showVideoFrame(frame: VideoFrame, loopTimeSec: number): Promise<void> {
		this.lastSyncedLoopTimeSec = loopTimeSec;
		const resolvedSource = this.stager.stageForTexture(
			frame,
			"background",
			frame.displayWidth,
			frame.displayHeight,
		);
		return this.presenter.presentWallpaperFrame(
			resolvedSource,
			frame.displayWidth,
			frame.displayHeight,
		);
	}

	private async syncVideoElement(timeSeconds: number): Promise<void> {
		const video = this.videoElement;
		if (!video) {
			return;
		}

		if (video.duration && Number.isFinite(video.duration)) {
			const targetTime = timeSeconds % video.duration;
			if (Math.abs(video.currentTime - targetTime) > 0.008) {
				if (this.seekPromise) {
					await this.seekPromise;
				}

				this.seekPromise = seekVideoToPresentedFrame(video, targetTime);

				try {
					await this.seekPromise;
				} finally {
					this.seekPromise = null;
				}
			}
		}

		void this.presenter.presentWallpaperFrame(video, video.videoWidth, video.videoHeight);
	}

	private async replaceForwardFrameSourceWithMediaElement(): Promise<boolean> {
		const sourceUrl = this.forwardFrameSourceUrl;
		this.forwardFrameSource?.cancel();
		void this.forwardFrameSource?.destroy();
		this.forwardFrameSource = null;
		this.forwardFrameSourceUrl = null;
		this.forwardFrameDurationSec = null;
		this.closeDecodedFrame();
		this.lastSyncedLoopTimeSec = null;

		return sourceUrl ? this.loadMediaElementSource(sourceUrl, sourceUrl) : false;
	}

	private async loadMediaElementSource(videoSrc: string, errorLabel: string): Promise<boolean> {
		if (this.videoElement) {
			releaseMediaElement(this.videoElement);
			this.videoElement = null;
		}
		this.seekPromise = null;
		this.revokeSource?.();
		this.revokeSource = null;

		let mediaSource: Awaited<ReturnType<typeof resolveMediaElementSource>>;
		try {
			mediaSource = await resolveMediaElementSource(videoSrc);
		} catch (error) {
			console.warn(
				"[FrameRenderer] Unable to resolve video wallpaper fallback source:",
				error,
			);
			return false;
		}
		this.revokeSource = mediaSource.revoke;

		const video = document.createElement("video");
		video.muted = true;
		video.loop = true;
		video.playsInline = true;
		video.preload = "auto";
		video.crossOrigin = getLocalMediaCrossOrigin(mediaSource.src) ?? null;
		video.src = mediaSource.src;
		video.load();

		if (!(await waitForWallpaperVideoReady(video))) {
			console.warn(`[FrameRenderer] Failed to load video wallpaper: ${errorLabel}`);
			releaseMediaElement(video);
			mediaSource.revoke();
			if (this.revokeSource === mediaSource.revoke) {
				this.revokeSource = null;
			}
			return false;
		}

		this.videoElement = video;
		this.lastSyncedLoopTimeSec = null;
		await this.presenter.presentWallpaperFrame(video, video.videoWidth, video.videoHeight);
		return true;
	}

	private closeDecodedFrame(): void {
		if (!this.decodedFrame) {
			return;
		}

		this.decodedFrame.close();
		this.decodedFrame = null;
	}
}
