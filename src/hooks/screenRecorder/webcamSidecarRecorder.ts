import { fixWebmDuration } from "@fix-webm-duration/fix";
import { notifyToastError } from "@/lib/notifications/toastBus";
import { RecordingFileWriter } from "../recordingFileWriter";
import {
	getVideoExtensionForMimeType,
	isWebmMimeType,
	selectWebcamRecordingMimeType,
} from "../recordingMimeType";
import {
	RECORDER_TIMESLICE_MS,
	RECORDING_FILE_PREFIX,
	stopActiveMediaRecorder,
	stopMediaStreamTracks,
	waitForMediaRecorderStop,
} from "./mediaRecorderControl";
import type { RecordingClock } from "./recordingClock";

const WEBCAM_BITRATE = 8_000_000;
const WEBCAM_WIDTH = 1280;
const WEBCAM_HEIGHT = 720;
const WEBCAM_FRAME_RATE = 30;
const WEBCAM_SUFFIX = "-webcam";

function webcamVideoConstraints(webcamDeviceId: string | undefined): MediaTrackConstraints {
	const size = {
		width: { ideal: WEBCAM_WIDTH },
		height: { ideal: WEBCAM_HEIGHT },
		frameRate: { ideal: WEBCAM_FRAME_RATE, max: WEBCAM_FRAME_RATE },
	};
	return webcamDeviceId ? { deviceId: { exact: webcamDeviceId }, ...size } : size;
}

/** The path of a webcam file the main process finished writing; tells the user when it failed. */
function savedWebcamPath(result: { success: boolean; path?: string; message?: string }) {
	if (!result.success) {
		console.error("Error saving webcam recording:", result.message);
		// The screen recording can still succeed, so only tell the user here.
		notifyToastError(result.message ?? "The webcam recording could not be saved.", {
			duration: 10000,
		});
	}
	return result.success ? (result.path ?? null) : null;
}

/**
 * Records the webcam in the renderer as a sidecar file next to the screen recording. Prepared
 * before the countdown, started with the main capture; `stop` resolves with the saved file.
 */
export class WebcamSidecarRecorder {
	private recorder: MediaRecorder | null = null;
	/** When the webcam recorder started (null until it does). */
	startTime: number | null = null;
	/** How far into the screen recording the webcam starts. */
	timeOffsetMs = 0;
	/** Resolves with the webcam file once the recorder has stopped and saved it. */
	pendingPathPromise: Promise<string | null> | null = null;
	resolvedPath: string | null = null;
	private stream: MediaStream | null = null;
	private writer: RecordingFileWriter | null = null;
	private stopPromise: Promise<string | null> | null = null;
	private stopResolver: ((path: string | null) => void) | null = null;

	constructor(
		private readonly sessionTimestamp: () => number | null,
		private readonly clock: RecordingClock,
	) {}

	private releaseStream() {
		stopMediaStreamTracks(this.stream);
		this.stream = null;
	}

	/**
	 * Acquire the webcam stream and prepare the MediaRecorder, but do NOT start
	 * recording yet. Call {@link begin} after the main recording
	 * has started so both begin at approximately the same time.
	 */
	async prepare(webcamEnabled: boolean, webcamDeviceId: string | undefined) {
		if (!webcamEnabled) {
			this.resolvedPath = null;
			this.pendingPathPromise = Promise.resolve(null);
			this.startTime = null;
			this.timeOffsetMs = 0;
			return;
		}

		try {
			this.stream = await navigator.mediaDevices.getUserMedia({
				video: webcamVideoConstraints(webcamDeviceId),
				audio: false,
			});
			this.createRecorder(this.stream);
		} catch (error) {
			console.warn(
				"Failed to start webcam recording; continuing without webcam layer:",
				error,
			);
			this.resolvedPath = null;
			this.pendingPathPromise = Promise.resolve(null);
			this.stopPromise = Promise.resolve(null);
			this.recorder = null;
			this.startTime = null;
			this.timeOffsetMs = 0;
			this.releaseStream();
		}
	}

	private createRecorder(stream: MediaStream) {
		const mimeType = selectWebcamRecordingMimeType();
		this.resolvedPath = null;
		this.stopPromise = new Promise((resolve) => {
			this.stopResolver = resolve;
		});
		this.pendingPathPromise = this.stopPromise;

		const recorder = new MediaRecorder(stream, {
			videoBitsPerSecond: WEBCAM_BITRATE,
			...(mimeType ? { mimeType } : {}),
		});

		this.recorder = recorder;
		const getWebcamFileName = () => {
			const sessionTimestamp = this.sessionTimestamp() ?? Date.now();
			return `${RECORDING_FILE_PREFIX}${sessionTimestamp}${WEBCAM_SUFFIX}${getVideoExtensionForMimeType(recorder.mimeType || mimeType)}`;
		};
		const writer = new RecordingFileWriter(window.electronAPI, getWebcamFileName, "webcam");
		this.writer = writer;
		recorder.ondataavailable = (event) => {
			if (event.data && event.data.size > 0) {
				writer.write(event.data);
			}
		};
		recorder.onerror = () => {
			this.stopResolver?.(null);
			this.stopResolver = null;
		};
		recorder.onstop = () =>
			this.finish(writer, recorder.mimeType || mimeType, getWebcamFileName());
	}

	/** The recorder stopped: save its file and resolve the pending path with it. */
	private async finish(
		writer: RecordingFileWriter,
		webcamMimeType: string | undefined,
		webcamFileName: string,
	) {
		try {
			// The final dataavailable fires before stop, so this includes the last chunk.
			if (writer.isCancelled) {
				await writer.discard();
				this.stopResolver?.(null);
				return;
			}

			const finished = await writer.finish(webcamFileName);
			if (finished.kind === "file") {
				this.stopResolver?.(savedWebcamPath(finished.result));
				return;
			}
			if (finished.kind === "empty") {
				this.stopResolver?.(null);
				return;
			}

			const path = await this.storeChunks(finished.chunks, webcamMimeType, webcamFileName);
			this.stopResolver?.(path);
		} catch (error) {
			console.error("Error saving webcam recording:", error);
			this.stopResolver?.(null);
		} finally {
			this.stopResolver = null;
			this.recorder = null;
			this.startTime = null;
			this.releaseStream();
		}
	}

	/** Saves chunks the main process could not stream to disk. */
	private async storeChunks(
		chunks: Blob[],
		webcamMimeType: string | undefined,
		fileName: string,
	) {
		const duration = Math.max(0, this.clock.durationMs(Date.now()) - this.timeOffsetMs);
		const webcamBlob = new Blob(chunks, webcamMimeType ? { type: webcamMimeType } : undefined);
		const finalBlob = isWebmMimeType(webcamMimeType)
			? await fixWebmDuration(webcamBlob, duration)
			: webcamBlob;
		const arrayBuffer = await finalBlob.arrayBuffer();
		const result = await window.electronAPI.storeRecordedVideo(arrayBuffer, fileName);
		return result.success ? (result.path ?? null) : null;
	}

	/** Drops a prepared, never-started webcam recorder and releases its camera stream. */
	releasePrepared() {
		this.recorder = null;
		this.stopResolver = null;
		this.stopPromise = null;
		this.pendingPathPromise = null;
		this.resolvedPath = null;
		this.startTime = null;
		this.releaseStream();
	}

	/** Start the prepared webcam MediaRecorder. Call after main recording begins. */
	begin() {
		const recorder = this.recorder;
		if (recorder?.state === "inactive") {
			this.startTime = Date.now();
			try {
				recorder.start(RECORDER_TIMESLICE_MS);
			} catch (error) {
				if (recorder.state === "inactive") {
					this.startTime = null;
				}
				throw error;
			}
		}
	}

	/** Stops the recorder and resolves with the saved webcam file (null when there is none). */
	async stop() {
		const recorder = this.recorder;
		const pending = this.stopPromise;

		if (recorder) {
			if (recorder.state !== "inactive") {
				recorder.stop();
			} else if (pending && this.stopResolver && this.startTime === null) {
				this.stopResolver(this.resolvedPath);
				this.stopResolver = null;
			}
		}

		const result = pending ? await pending : this.resolvedPath;
		this.stopPromise = null;
		this.pendingPathPromise = null;
		this.resolvedPath = result ?? null;
		if (recorder) {
			this.recorder = null;
		}
		return result ?? null;
	}

	pause() {
		if (this.recorder?.state === "recording") {
			this.recorder.pause();
		}
	}

	resume() {
		if (this.recorder?.state === "paused") {
			this.recorder.resume();
		}
	}

	/** Throws the webcam take away. Resolves once its recorder has stopped. */
	discard() {
		this.writer?.cancel();
		const stopped = waitForMediaRecorderStop(this.recorder);
		stopActiveMediaRecorder(this.recorder);
		this.recorder = null;
		this.startTime = null;
		this.timeOffsetMs = 0;
		this.releaseStream();
		this.pendingPathPromise = null;
		this.resolvedPath = null;
		return stopped;
	}

	/** Releases the camera and stops an active recorder (its file is still saved). */
	releaseCapture() {
		this.releaseStream();
		stopActiveMediaRecorder(this.recorder);
	}
}
