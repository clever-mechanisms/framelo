import { getLocalMediaCrossOrigin } from "@/lib/localMediaUrl";
import { clampMediaTimeToDuration } from "@/lib/mediaTiming";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import { getWebcamMediaTargetTimeSeconds } from "@/lib/scene/webcam/webcamSync";
import { ForwardFrameSource } from "../forwardFrameSource";
import { resolveMediaElementSource } from "../localMediaSource";
import { releaseMediaElement, seekVideoToPresentedFrame } from "./mediaElementSync";

const WEBCAM_MEDIA_ELEMENT_READY_TIMEOUT_MS = 5_000;

/** Resolves once `video` has a current frame (true), errors or times out (false). */
function waitForWebcamVideoReady(video: HTMLVideoElement): Promise<boolean> {
	return new Promise<boolean>((resolve) => {
		let readyTimeout: number | null = null;
		const onReady = () => {
			if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
				return;
			}
			cleanup();
			resolve(true);
		};
		const onError = () => {
			cleanup();
			resolve(false);
		};
		const cleanup = () => {
			video.removeEventListener("loadeddata", onReady);
			video.removeEventListener("canplay", onReady);
			video.removeEventListener("canplaythrough", onReady);
			video.removeEventListener("error", onError);
			if (readyTimeout !== null) {
				window.clearTimeout(readyTimeout);
				readyTimeout = null;
			}
		};

		if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
			resolve(true);
			return;
		}

		video.addEventListener("loadeddata", onReady, { once: true });
		video.addEventListener("canplay", onReady, { once: true });
		video.addEventListener("canplaythrough", onReady, { once: true });
		video.addEventListener("error", onError, { once: true });
		readyTimeout = window.setTimeout(() => {
			console.warn(
				`[FrameRenderer] Webcam media element fallback did not become ready within ${WEBCAM_MEDIA_ELEMENT_READY_TIMEOUT_MS}ms`,
			);
			onError();
		}, WEBCAM_MEDIA_ELEMENT_READY_TIMEOUT_MS);
	});
}

/**
 * The webcam recording during export: decoded forward with a frame source, or synced through
 * a media element when the decoder is unavailable or fails.
 */
export class ExportWebcamSource {
	private forwardFrameSource: ForwardFrameSource | null = null;
	private decodedFrame: VideoFrame | null = null;
	private lastSyncedTime: number | null = null;
	private videoElement: HTMLVideoElement | null = null;
	private revokeSource: (() => void) | null = null;
	private seekPromise: Promise<void> | null = null;

	constructor(
		private readonly webcamUrl: string,
		private readonly webcam: Pick<WebcamSettings, "timeOffsetMs">,
	) {}

	/** Whether a decoder or media element is ready to sync. */
	get isActive(): boolean {
		return Boolean(this.forwardFrameSource || this.videoElement);
	}

	/** The frame to show: the last decoded frame, else the media element. */
	get liveSource(): VideoFrame | HTMLVideoElement | null {
		return this.decodedFrame ?? this.videoElement;
	}

	/** The media element when it is the live source, so its playback state can be checked. */
	get activeVideoElement(): HTMLVideoElement | null {
		return this.decodedFrame ? null : this.videoElement;
	}

	/** Webcam seconds of the last frame known to be synced, or null. */
	get lastSyncedTimeSeconds(): number | null {
		return this.lastSyncedTime;
	}

	/** Opens the webcam with the decoder, else its media element. */
	async open(): Promise<void> {
		try {
			const frameSource = new ForwardFrameSource();
			await frameSource.initialize(this.webcamUrl);
			this.forwardFrameSource = frameSource;
			this.videoElement = null;
			this.seekPromise = null;
			this.lastSyncedTime = null;
			return;
		} catch (error) {
			console.warn(
				"[FrameRenderer] Decoder-backed webcam source unavailable during export; falling back to media element sync:",
				error,
			);
		}

		await this.loadMediaElementSource();
		this.lastSyncedTime = null;
	}

	/** The webcam time that should show at `targetTime` seconds of the recording. */
	expectedTargetTimeSeconds(targetTime: number): number {
		return getWebcamMediaTargetTimeSeconds({
			currentTime: targetTime,
			webcamDuration: Number.isFinite(this.videoElement?.duration)
				? this.videoElement?.duration
				: null,
			timeOffsetMs: this.webcam.timeOffsetMs,
		});
	}

	/** Brings the webcam frame to `targetTime` seconds of the recording. */
	async sync(targetTime: number): Promise<void> {
		const webcamTargetTime = this.expectedTargetTimeSeconds(targetTime);

		const frameSource = this.forwardFrameSource;
		if (frameSource) {
			const clampedTime = clampMediaTimeToDuration(webcamTargetTime, null);
			try {
				const decodedFrame = await frameSource.getFrameAtTime(clampedTime);
				this.closeDecodedFrame();
				this.decodedFrame = decodedFrame;
				if (decodedFrame) {
					this.lastSyncedTime = clampedTime;
				}
				return;
			} catch (error) {
				await this.replaceDecoderWithMediaElement(frameSource, error);
			}
		}

		const webcamVideo = this.videoElement;
		if (!webcamVideo) {
			return;
		}

		const clampedTime = clampMediaTimeToDuration(
			webcamTargetTime,
			Number.isFinite(webcamVideo.duration) ? webcamVideo.duration : null,
		);

		if (Math.abs(webcamVideo.currentTime - clampedTime) <= 0.008) {
			this.lastSyncedTime = clampedTime;
			return;
		}

		if (this.seekPromise) {
			await this.seekPromise;
		}

		this.seekPromise = seekVideoToPresentedFrame(webcamVideo, clampedTime).then(() => {
			if (Math.abs(webcamVideo.currentTime - clampedTime) <= 0.02) {
				this.lastSyncedTime = clampedTime;
			}
		});

		try {
			await this.seekPromise;
		} finally {
			this.seekPromise = null;
		}
	}

	/** Stops the decoder and the media element and closes the held frame. */
	dispose(): void {
		this.forwardFrameSource?.cancel();
		void this.forwardFrameSource?.destroy();
		this.forwardFrameSource = null;
		this.closeDecodedFrame();
		if (this.videoElement) {
			releaseMediaElement(this.videoElement);
			this.videoElement = null;
		}
		this.revokeSource?.();
		this.revokeSource = null;
		this.lastSyncedTime = null;
	}

	/** The decoder failed: drop it and continue with the media element (when it loads). */
	private async replaceDecoderWithMediaElement(
		frameSource: ForwardFrameSource,
		error: unknown,
	): Promise<void> {
		console.warn(
			"[FrameRenderer] Decoder-backed webcam source failed during export; falling back to media element sync:",
			error,
		);
		frameSource.cancel();
		void frameSource.destroy();
		this.forwardFrameSource = null;
		this.closeDecodedFrame();
		this.lastSyncedTime = null;
		await this.loadMediaElementSource();
	}

	private clearMediaElement(): void {
		if (this.videoElement) {
			releaseMediaElement(this.videoElement);
		}

		this.videoElement = null;
		this.seekPromise = null;
		this.revokeSource?.();
		this.revokeSource = null;
	}

	private async loadMediaElementSource(): Promise<boolean> {
		this.clearMediaElement();

		let webcamSource: Awaited<ReturnType<typeof resolveMediaElementSource>>;
		try {
			webcamSource = await resolveMediaElementSource(this.webcamUrl);
		} catch (error) {
			console.warn("[FrameRenderer] Unable to resolve webcam media element source:", error);
			return false;
		}
		this.revokeSource = webcamSource.revoke;

		const video = document.createElement("video");
		video.crossOrigin = getLocalMediaCrossOrigin(webcamSource.src) ?? null;
		video.src = webcamSource.src;
		video.muted = true;
		video.preload = "auto";
		video.playsInline = true;
		video.load();

		const ready = await waitForWebcamVideoReady(video);
		if (ready && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
			this.videoElement = video;
			this.lastSyncedTime = null;
			return true;
		}

		console.warn("[FrameRenderer] Webcam overlay unavailable during export");
		releaseMediaElement(video);
		this.clearMediaElement();
		return false;
	}

	private closeDecodedFrame(): void {
		if (!this.decodedFrame) {
			return;
		}

		this.decodedFrame.close();
		this.decodedFrame = null;
	}
}
