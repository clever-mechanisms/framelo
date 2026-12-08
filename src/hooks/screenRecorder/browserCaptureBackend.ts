import { fixWebmDuration } from "@fix-webm-duration/fix";
import {
	computeBrowserRecordingBitrate,
	loadBrowserRecordingFrameRate,
	loadRecordingQuality,
} from "@/lib/recordingQuality";
import { type FinishedRecording, RecordingFileWriter } from "../recordingFileWriter";
import {
	getVideoExtensionForMimeType,
	isWebmMimeType,
	selectRecordingMimeType,
} from "../recordingMimeType";
import {
	BrowserCaptureStreams,
	resolveBrowserCaptureSource,
	TARGET_HEIGHT,
	TARGET_WIDTH,
} from "./browserCaptureStreams";
import { createBrowserRecordingOptions, getBrowserAudioBitrate } from "./browserRecorderOptions";
import type {
	CaptureBackend,
	PreparedRecordingStart,
	RecordingStartOptions,
} from "./captureBackend";
import {
	RECORDER_TIMESLICE_MS,
	RECORDING_FILE_PREFIX,
	stopActiveMediaRecorder,
	waitForMediaRecorderStop,
} from "./mediaRecorderControl";
import type { MicrophoneLabConfig } from "./microphoneProfile";
import type { RecorderSessionPort as RecorderSession } from "./recorderSessionTypes";
import {
	finalizeRecordingSession,
	publishBrowserWebcamInBackground,
} from "./recordingFinalization";

const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const CODEC_ALIGNMENT = 2;
const BITS_PER_MEGABIT = 1_000_000;

type BrowserVideoStoreResult = { success: boolean; path?: string; message?: string };

/** Stores the screen file the writer finished (or the in-memory chunks). */
async function storeBrowserRecording(
	finished: Exclude<FinishedRecording, { kind: "empty" }>,
	recordingBlobType: string | undefined,
	durationMs: number,
	videoFileName: string,
): Promise<BrowserVideoStoreResult> {
	if (finished.kind === "file") {
		// The main process already wrote the WebM duration (writeWebmDuration).
		return finished.result;
	}
	const buggyBlob = new Blob(
		finished.chunks,
		recordingBlobType ? { type: recordingBlobType } : undefined,
	);
	const videoBlob = isWebmMimeType(recordingBlobType)
		? await fixWebmDuration(buggyBlob, durationMs)
		: buggyBlob;
	return window.electronAPI.storeRecordedVideo(await videoBlob.arrayBuffer(), videoFileName);
}

/** Records a desktop getUserMedia stream with MediaRecorder, streaming chunks to a file. */
export class BrowserCaptureBackend implements CaptureBackend {
	readonly runsOwnCountdown = false;
	readonly streams: BrowserCaptureStreams;
	private mediaRecorder: MediaRecorder | null = null;
	// Chunks go straight to a file in the main process; cancel marks the writer discarded.
	private screenWriter: RecordingFileWriter | null = null;

	constructor(
		private readonly session: RecorderSession,
		labConfig: MicrophoneLabConfig,
	) {
		this.streams = new BrowserCaptureStreams(labConfig, () =>
			session.ui.setMicrophoneEnabledWithoutSaving(false),
		);
	}

	async start(
		prepared: PreparedRecordingStart,
		options: RecordingStartOptions,
		startWasCancelled: () => boolean,
	) {
		const { session } = this;
		if (startWasCancelled()) return;
		session.hideEditorOverlayCursorByDefault = true;

		const browserCaptureSource = await resolveBrowserCaptureSource(prepared.selectedSource);
		// Preferences > Recording.
		const targetFrameRate = await loadBrowserRecordingFrameRate(
			window.electronAPI.getMaxDisplayRefreshRate,
		);
		const recordingQuality = loadRecordingQuality();

		if (
			browserCaptureSource?.id?.startsWith("screen:fallback:") ||
			browserCaptureSource?.id?.startsWith("window:fallback:")
		) {
			throw new Error(
				"Selected display is not available for browser capture on this system.",
			);
		}

		const { videoTrack, systemAudioIncluded } = await this.streams.acquire(
			browserCaptureSource.id,
			targetFrameRate,
			options,
		);

		if (!this.streams.stream || !videoTrack) {
			throw new Error("Media stream is not available.");
		}

		const recorder = await this.createRecorder(
			videoTrack,
			systemAudioIncluded,
			targetFrameRate,
			recordingQuality,
		);
		const mainStartedAt = Date.now();
		session.startTakeClock(mainStartedAt);
		if (startWasCancelled()) return;
		recorder.start(RECORDER_TIMESLICE_MS);
		session.updateRecording(true);
		await session.notifyRecordingStarted(
			mainStartedAt,
			"Failed to notify main process that recording started:",
		);
	}

	/** Locks the track to the target size and rate where it can, then creates its recorder. */
	private async createRecorder(
		videoTrack: MediaStreamTrack,
		systemAudioIncluded: boolean,
		targetFrameRate: number,
		recordingQuality: ReturnType<typeof loadRecordingQuality>,
	) {
		try {
			await videoTrack.applyConstraints({
				frameRate: { ideal: targetFrameRate, max: targetFrameRate },
				width: { ideal: TARGET_WIDTH, max: TARGET_WIDTH },
				height: { ideal: TARGET_HEIGHT, max: TARGET_HEIGHT },
			} as MediaTrackConstraints);
		} catch (error) {
			console.warn(
				"Unable to lock 4K/60fps constraints, using best available track settings.",
				error,
			);
		}

		let {
			width = DEFAULT_WIDTH,
			height = DEFAULT_HEIGHT,
			frameRate = targetFrameRate,
		} = videoTrack.getSettings();

		width = Math.floor(width / CODEC_ALIGNMENT) * CODEC_ALIGNMENT;
		height = Math.floor(height / CODEC_ALIGNMENT) * CODEC_ALIGNMENT;

		const videoBitsPerSecond = computeBrowserRecordingBitrate(
			width,
			height,
			targetFrameRate,
			recordingQuality,
		);
		const mimeType = selectRecordingMimeType();

		console.log(
			`Recording at ${width}x${height} @ ${frameRate ?? targetFrameRate}fps using ${mimeType ?? "browser default"} / ${Math.round(
				videoBitsPerSecond / BITS_PER_MEGABIT,
			)} Mbps`,
		);

		// Read again after the await above, as a stop in the meantime clears it.
		const stream = this.streams.stream as MediaStream;
		const hasAudio = stream.getAudioTracks().length > 0;
		const recorder = new MediaRecorder(
			stream,
			createBrowserRecordingOptions({
				audioBitsPerSecond: getBrowserAudioBitrate(hasAudio, systemAudioIncluded),
				mimeType,
				videoBitsPerSecond,
			}),
		);

		this.mediaRecorder = recorder;
		const getScreenFileName = () => {
			const timestamp = this.session.sessionTimestamp ?? Date.now();
			return `${RECORDING_FILE_PREFIX}${timestamp}${getVideoExtensionForMimeType(recorder.mimeType || mimeType)}`;
		};
		const writer = new RecordingFileWriter(window.electronAPI, getScreenFileName, "screen");
		this.screenWriter = writer;
		recorder.ondataavailable = (event) => {
			if (event.data && event.data.size > 0) writer.write(event.data);
		};
		recorder.onstop = () => this.finish(recorder, writer, mimeType, getScreenFileName);
		recorder.onerror = () => {
			this.session.updateRecording(false);
		};
		return recorder;
	}

	/** The recorder stopped: save the file and open the editor. */
	private async finish(
		recorder: MediaRecorder,
		writer: RecordingFileWriter,
		mimeType: string | undefined,
		getScreenFileName: () => string,
	) {
		const { session } = this;
		session.cleanupCapturedMedia();
		if (writer.isCancelled) {
			await writer.discard();
			session.dispatch("finalizingEnded");
			return;
		}

		const duration = session.clock.durationMs(Date.now());
		const recordingBlobType = recorder.mimeType || mimeType;
		const videoFileName = getScreenFileName();

		try {
			// The final dataavailable fires before stop, so this includes the last chunk.
			const finished = await writer.finish(videoFileName);
			if (finished.kind === "empty") {
				session.dispatch("finalizingEnded");
				return;
			}
			const videoResult = await storeBrowserRecording(
				finished,
				recordingBlobType,
				duration,
				videoFileName,
			);
			if (!videoResult.success) {
				console.error("Failed to store video:", videoResult.message);
				await session.notifyFinalizationFailure(
					videoResult.message || "Failed to store the recording.",
				);
				return;
			}

			if (videoResult.path) {
				const finalVideoPath = videoResult.path;
				// 1. Launch editor immediately (Optimistic UI)
				await finalizeRecordingSession(session, finalVideoPath, null);

				// 2. Background webcam processing
				void publishBrowserWebcamInBackground(session, finalVideoPath);
			} else {
				await session.notifyFinalizationFailure("Failed to save the recording.");
			}
		} catch (error) {
			console.error("Error saving recording:", error);
			const message = error instanceof Error ? error.message : String(error);
			await session.notifyFinalizationFailure(`Failed to finalize the recording. ${message}`);
		}
	}

	stop() {
		const { session } = this;
		const recorder = this.mediaRecorder;
		const recorderState = recorder?.state;
		if (!recorder || (recorderState !== "recording" && recorderState !== "paused")) {
			return;
		}
		if (recorderState === "paused") {
			try {
				recorder.resume();
				session.clock.markResumed(Date.now());
			} catch (error) {
				console.warn("Failed to resume recorder before stopping:", error);
			}
		}
		session.webcam.pendingPathPromise = session.webcam.stop();
		try {
			recorder.requestData();
		} catch (error) {
			console.warn("Failed to flush recorder before stopping:", error);
		}
		recorder.stop();
		session.updateRecording(false);
		session.dispatch("finalizingStarted");
		window.electronAPI.setRecordingState(false);
	}

	pause() {
		const recorder = this.mediaRecorder;
		if (recorder?.state !== "recording") return;
		recorder.pause();
		this.session.webcam.pause();
		void this.session.enterPause();
	}

	resume() {
		const recorder = this.mediaRecorder;
		if (recorder?.state !== "paused") return;
		recorder.resume();
		this.session.webcam.resume();
		void this.session.leavePause();
	}

	async cancel(recordersStopped: Promise<void>[]) {
		const { session } = this;
		const recorder = this.mediaRecorder;
		if (recorder) {
			// Its onstop clears the captured streams, so a restart must wait for it.
			recordersStopped.push(waitForMediaRecorderStop(recorder));
			this.screenWriter?.cancel();
			session.cleanupCapturedMedia();
			stopActiveMediaRecorder(recorder);
			session.updateRecording(false);
			window.electronAPI.setRecordingState(false);
		}
		await Promise.allSettled(recordersStopped);
	}

	releaseOnUnmount() {
		stopActiveMediaRecorder(this.mediaRecorder);
	}
}
