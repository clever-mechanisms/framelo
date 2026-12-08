import { notifyToastError } from "@/lib/notifications/toastBus";
import { AUDIO_BITRATE_VOICE } from "./browserRecorderOptions";
import { RECORDER_TIMESLICE_MS, stopMediaStreamTracks } from "./mediaRecorderControl";
import {
	type BrowserMicrophoneProfile,
	createAudioInputDeviceSnapshot,
	createMicrophoneTrackSettingsSnapshot,
	createProcessedMicrophoneConstraints,
	type MicrophoneAudioInputDeviceSnapshot,
	type MicrophoneLabConfig,
	type MicrophoneTrackSettingsSnapshot,
	waitForFirstMicrophoneSample,
} from "./microphoneProfile";
import { getErrorMessage } from "./recorderErrors";

const MICROPHONE_SIDECAR_ERROR_TOAST_ID = "recording-microphone-sidecar-error";

type MicrophoneFallbackChunkEvent = {
	index: number;
	size: number;
	elapsedMs: number;
	deltaMs: number | null;
	recordedElapsedMs: number;
	recordedDeltaMs: number | null;
};
type MicrophoneFallbackPauseInterval = {
	startElapsedMs: number;
	endElapsedMs?: number;
	durationMs?: number;
};
type MicrophoneFallbackRecorderMetadata = {
	mimeType: string;
	audioBitsPerSecond: number;
	timesliceMs: number;
};
type MicrophoneSidecarOptions = {
	startDelayMs?: number;
	browserMicrophoneProfile?: BrowserMicrophoneProfile;
	requestedBrowserMicrophoneProfile?: string | null;
	requestedConstraints?: MediaStreamConstraints;
	mediaTrackSettings?: MicrophoneTrackSettingsSnapshot;
	audioInputDevices?: MicrophoneAudioInputDeviceSnapshot[];
	mediaRecorder?: MicrophoneFallbackRecorderMetadata;
	chunkEvents?: MicrophoneFallbackChunkEvent[];
	pauseIntervals?: MicrophoneFallbackPauseInterval[];
};

/**
 * Records the microphone in the renderer as a sidecar file next to a native capture, when the
 * capture helper can't record it (or the audio lab bypasses it). Keeps the timing diagnostics
 * stored with the sidecar.
 */
export class MicFallbackRecorder {
	/** The prepared or running recorder; it owns live microphone tracks once prepared. */
	recorder: MediaRecorder | null = null;
	/** How long after the main capture the microphone started recording. */
	startDelayMs: number | null = null;
	trackSettings: MicrophoneTrackSettingsSnapshot | null = null;
	private chunks: Blob[] = [];
	private requestedConstraints: MediaStreamConstraints | null = null;
	private audioInputDevices: MicrophoneAudioInputDeviceSnapshot[] | null = null;
	private recorderMetadata: MicrophoneFallbackRecorderMetadata | null = null;
	private profile: BrowserMicrophoneProfile | null = null;
	private chunkEvents: MicrophoneFallbackChunkEvent[] = [];
	private recorderStartedAt: number | null = null;
	private pauseStartedAt: number | null = null;
	private pausedDurationMs = 0;
	private pauseIntervals: MicrophoneFallbackPauseInterval[] = [];

	constructor(private readonly labConfig: MicrophoneLabConfig) {}

	private recordedElapsedMs(now = performance.now()) {
		const startedAt = this.recorderStartedAt;
		if (startedAt === null) {
			return 0;
		}

		const currentPauseDurationMs =
			this.pauseStartedAt === null ? 0 : Math.max(0, now - this.pauseStartedAt);
		return Math.max(
			0,
			Math.round(now - startedAt - this.pausedDurationMs - currentPauseDurationMs),
		);
	}

	private resetTimingDiagnostics() {
		this.chunkEvents = [];
		this.recorderStartedAt = null;
		this.pauseStartedAt = null;
		this.pausedDurationMs = 0;
		this.pauseIntervals = [];
	}

	/** Forgets what describes the take: track settings, constraints, devices, diagnostics. */
	private resetDescription() {
		this.trackSettings = null;
		this.requestedConstraints = null;
		this.audioInputDevices = null;
		this.recorderMetadata = null;
		this.profile = null;
		this.resetTimingDiagnostics();
	}

	/** Forgets the take's start delay and description. */
	resetMetadata() {
		this.startDelayMs = null;
		this.resetDescription();
	}

	/** Stops a prepared or running recorder and its microphone, dropping what it recorded. */
	release() {
		const recorder = this.recorder;
		if (!recorder) {
			return;
		}
		try {
			if (recorder.state !== "inactive") {
				recorder.stop();
			}
			recorder.stream?.getTracks().forEach((track) => track.stop());
		} catch {
			/* ignore */
		}
		this.recorder = null;
		this.chunks = [];
		this.resetDescription();
	}

	private readonly appendChunk = (event: BlobEvent) => {
		if (event.data.size <= 0) {
			return;
		}

		this.chunks.push(event.data);
		const startedAt = this.recorderStartedAt;
		if (startedAt === null) {
			return;
		}

		const now = performance.now();
		const elapsedMs = Math.max(0, Math.round(now - startedAt));
		const recordedElapsedMs = this.recordedElapsedMs(now);
		const previous = this.chunkEvents.at(-1);
		this.chunkEvents.push({
			index: this.chunkEvents.length,
			size: event.data.size,
			elapsedMs,
			deltaMs: previous ? Math.max(0, elapsedMs - previous.elapsedMs) : null,
			recordedElapsedMs,
			recordedDeltaMs: previous
				? Math.max(0, recordedElapsedMs - previous.recordedElapsedMs)
				: null,
		});
	};

	private closePauseInterval(now = performance.now()) {
		const pauseStartedAt = this.pauseStartedAt;
		if (pauseStartedAt === null) {
			return;
		}

		const durationMs = Math.max(0, Math.round(now - pauseStartedAt));
		this.pausedDurationMs += durationMs;
		const startedAt = this.recorderStartedAt ?? now;
		const lastInterval = this.pauseIntervals.at(-1);
		if (lastInterval && lastInterval.endElapsedMs === undefined) {
			lastInterval.endElapsedMs = Math.max(
				lastInterval.startElapsedMs,
				Math.round(now - startedAt),
			);
			lastInterval.durationMs = durationMs;
		}
		this.pauseStartedAt = null;
	}

	/** Opens the microphone and prepares its recorder, without starting it. */
	async prepare(microphoneDeviceId: string | undefined) {
		const profile = this.labConfig.profile;
		const audioBitsPerSecond = AUDIO_BITRATE_VOICE;
		const microphoneConstraints = createProcessedMicrophoneConstraints(
			microphoneDeviceId,
			profile,
		);
		this.requestedConstraints = microphoneConstraints;
		const micStream = await navigator.mediaDevices.getUserMedia(microphoneConstraints);
		try {
			const microphoneTrack = micStream.getAudioTracks()[0];
			if (microphoneTrack) await waitForFirstMicrophoneSample(microphoneTrack);
			this.trackSettings = createMicrophoneTrackSettingsSnapshot(micStream);
			this.audioInputDevices = await createAudioInputDeviceSnapshot().catch(() => null);
			console.info("Browser microphone track settings:", this.trackSettings);
			console.info("Browser microphone audio input devices:", this.audioInputDevices);
			this.chunks = [];
			const recorder = new MediaRecorder(micStream, {
				mimeType: "audio/webm;codecs=opus",
				audioBitsPerSecond,
			});
			this.profile = profile;
			this.recorderMetadata = {
				mimeType: recorder.mimeType,
				audioBitsPerSecond,
				timesliceMs: RECORDER_TIMESLICE_MS,
			};
			this.resetTimingDiagnostics();
			recorder.ondataavailable = this.appendChunk;
			this.recorder = recorder;
			return recorder;
		} catch (error) {
			micStream.getTracks().forEach((track) => track.stop());
			throw error;
		}
	}

	begin(recorder: MediaRecorder, mainStartedAt: number) {
		this.recorderStartedAt = performance.now();
		this.startDelayMs = Math.max(0, Date.now() - mainStartedAt);
		recorder.start(RECORDER_TIMESLICE_MS);
	}

	/** Stops the recorder and resolves with what it recorded (null when nothing). */
	stop(): Promise<Blob | null> {
		return new Promise((resolve) => {
			const recorder = this.recorder;
			if (!recorder || recorder.state === "inactive") {
				// A prepared microphone owns live tracks even before recording begins.
				stopMediaStreamTracks(recorder?.stream);
				this.recorder = null;
				resolve(null);
				return;
			}
			this.closePauseInterval();
			recorder.ondataavailable = this.appendChunk;
			recorder.onstop = () => {
				const blob =
					this.chunks.length > 0
						? new Blob(this.chunks, { type: recorder.mimeType })
						: null;
				this.chunks = [];
				stopMediaStreamTracks(recorder.stream);
				this.recorder = null;
				this.recorderStartedAt = null;
				resolve(blob);
			};
			recorder.stop();
		});
	}

	pause() {
		const recorder = this.recorder;
		if (recorder?.state !== "recording") {
			return;
		}

		try {
			recorder.requestData();
		} catch (error) {
			console.warn("Failed to flush microphone fallback chunk before pause:", error);
		}

		recorder.pause();
		const now = performance.now();
		const startedAt = this.recorderStartedAt ?? now;
		this.pauseStartedAt = now;
		this.pauseIntervals.push({
			startElapsedMs: Math.max(0, Math.round(now - startedAt)),
		});
	}

	resume() {
		const recorder = this.recorder;
		if (recorder?.state !== "paused") {
			return;
		}

		this.closePauseInterval();
		recorder.resume();
	}

	/**
	 * Saves the recorded microphone next to `finalPath`. False (after telling the user) when
	 * there was nothing to save or saving failed. Forgets the take's metadata either way.
	 */
	async store(
		blobPromise: Promise<Blob | null> | null | undefined,
		finalPath: string,
		startDelayMs?: number | null,
		mediaTrackSettings?: MicrophoneTrackSettingsSnapshot | null,
	) {
		const blob = await blobPromise;
		if (!blob) {
			this.resetMetadata();
			return false;
		}

		try {
			const arrayBuffer = await blob.arrayBuffer();
			const result = await window.electronAPI.storeMicrophoneSidecar(
				arrayBuffer,
				finalPath,
				this.sidecarOptions(startDelayMs, mediaTrackSettings),
			);
			if (!result.success) {
				const errorMessage =
					result.error || "Failed to save the fallback microphone audio track";
				console.warn("Failed to store microphone sidecar:", errorMessage);
				notifyToastError(
					`${errorMessage}. Recording was saved without the fallback microphone track.`,
					{ id: MICROPHONE_SIDECAR_ERROR_TOAST_ID, duration: 10000 },
				);
				return false;
			}
			return true;
		} catch (error) {
			console.warn("Failed to store microphone sidecar:", error);
			notifyToastError(
				`${getErrorMessage(error)}. Recording was saved without the fallback microphone track.`,
				{ id: MICROPHONE_SIDECAR_ERROR_TOAST_ID, duration: 10000 },
			);
			return false;
		} finally {
			this.resetMetadata();
		}
	}

	/** What the sidecar's metadata records about how the microphone was captured. */
	private sidecarOptions(
		startDelayMs: number | null | undefined,
		mediaTrackSettings: MicrophoneTrackSettingsSnapshot | null | undefined,
	): MicrophoneSidecarOptions {
		const effectiveStartDelayMs = startDelayMs ?? this.startDelayMs;
		const effectiveTrackSettings = mediaTrackSettings ?? this.trackSettings;
		const requestedProfile = this.labConfig.requestedProfile;
		return {
			...(Number.isFinite(effectiveStartDelayMs) && (effectiveStartDelayMs ?? 0) >= 0
				? { startDelayMs: effectiveStartDelayMs ?? 0 }
				: {}),
			browserMicrophoneProfile: this.profile ?? this.labConfig.profile,
			...(requestedProfile ? { requestedBrowserMicrophoneProfile: requestedProfile } : {}),
			...(this.requestedConstraints
				? { requestedConstraints: this.requestedConstraints }
				: {}),
			...(effectiveTrackSettings ? { mediaTrackSettings: effectiveTrackSettings } : {}),
			...(this.audioInputDevices ? { audioInputDevices: this.audioInputDevices } : {}),
			...(this.recorderMetadata ? { mediaRecorder: this.recorderMetadata } : {}),
			...(this.chunkEvents.length > 0 ? { chunkEvents: [...this.chunkEvents] } : {}),
			...(this.pauseIntervals.length > 0
				? { pauseIntervals: this.pauseIntervals.map((interval) => ({ ...interval })) }
				: {}),
		};
	}
}
