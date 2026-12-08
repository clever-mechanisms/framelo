import type { SelectedSource } from "../../../shared/ipc/types";
import { acquireBrowserScreenCapture } from "../browserScreenCapture";
import type { RecordingStartOptions } from "./captureBackend";
import { stopMediaStreamTracks } from "./mediaRecorderControl";
import {
	createProcessedMicrophoneConstraints,
	type MicrophoneLabConfig,
} from "./microphoneProfile";

export const TARGET_WIDTH = 3840;
export const TARGET_HEIGHT = 2160;
const MIN_FRAME_RATE = 30;
const CHROME_MEDIA_SOURCE = "desktop";
const MIC_GAIN_BOOST = 1.4;

type DesktopCaptureMediaDevices = {
	getUserMedia: (constraints: unknown) => Promise<MediaStream>;
};

type BrowserAudioSetup = Pick<
	RecordingStartOptions,
	"microphoneEnabled" | "microphoneDeviceId" | "systemAudioEnabled"
>;

/** The live desktop source for a `screen:` source whose id changed since it was picked. */
export async function resolveBrowserCaptureSource(source: SelectedSource) {
	if (!source?.id?.startsWith("screen:")) {
		return source;
	}

	try {
		const liveSources = await window.electronAPI.getSources({
			types: ["screen"],
			thumbnailSize: { width: 0, height: 0 },
			fetchWindowIcons: false,
		});

		const exactMatch = liveSources.find((candidate) => candidate.id === source.id);
		if (exactMatch) {
			return {
				...source,
				id: exactMatch.id,
				name: exactMatch.name ?? source.name,
				display_id: exactMatch.display_id ?? source.display_id,
			};
		}

		const displayMatch = liveSources.find(
			(candidate) => String(candidate.display_id ?? "") === String(source.display_id ?? ""),
		);
		if (displayMatch) {
			return {
				...source,
				id: displayMatch.id,
				name: displayMatch.name ?? source.name,
				display_id: displayMatch.display_id ?? source.display_id,
			};
		}
	} catch (error) {
		console.warn("Failed to resolve browser capture source:", error);
	}

	return source;
}

/**
 * The media a browser recording captures: the desktop video, plus system audio and the
 * microphone, mixed into one track when both are on.
 */
export class BrowserCaptureStreams {
	/** What the MediaRecorder records. */
	stream: MediaStream | null = null;
	private screenStream: MediaStream | null = null;
	private microphoneStream: MediaStream | null = null;
	private mixingContext: AudioContext | null = null;

	constructor(
		private readonly labConfig: MicrophoneLabConfig,
		private readonly onMicrophoneDenied: () => void,
	) {}

	/** Captures the browser recording's stream into `stream`. */
	async acquire(sourceId: string | undefined, targetFrameRate: number, audio: BrowserAudioSetup) {
		const mediaDevices = navigator.mediaDevices as DesktopCaptureMediaDevices;
		const browserScreenVideoConstraints = {
			mandatory: {
				chromeMediaSource: CHROME_MEDIA_SOURCE,
				chromeMediaSourceId: sourceId,
				maxWidth: TARGET_WIDTH,
				maxHeight: TARGET_HEIGHT,
				maxFrameRate: targetFrameRate,
				minFrameRate: MIN_FRAME_RATE,
				googCaptureCursor: false,
			},
			cursor: "never",
		};

		if (audio.microphoneEnabled || audio.systemAudioEnabled) {
			return this.acquireWithAudio(
				mediaDevices,
				sourceId,
				browserScreenVideoConstraints,
				audio,
			);
		}
		const mediaStream = await mediaDevices.getUserMedia({
			audio: false,
			video: browserScreenVideoConstraints,
		});

		this.stream = mediaStream;
		return { videoTrack: mediaStream.getVideoTracks()[0], systemAudioIncluded: false };
	}

	/** Captures the screen with system audio and/or the microphone into `stream`. */
	private async acquireWithAudio(
		mediaDevices: DesktopCaptureMediaDevices,
		sourceId: string | undefined,
		videoConstraints: unknown,
		audio: BrowserAudioSetup,
	) {
		const screenMediaStream = await acquireBrowserScreenCapture({
			audio: audio.systemAudioEnabled,
			request: (withAudio) =>
				mediaDevices.getUserMedia({
					audio: withAudio
						? {
								mandatory: {
									chromeMediaSource: CHROME_MEDIA_SOURCE,
									chromeMediaSourceId: sourceId,
								},
							}
						: false,
					video: videoConstraints,
				}),
			onAudioFallback: () => {
				alert(
					"System audio is not available for this source. Recording will continue without system audio.",
				);
			},
		});

		this.screenStream = screenMediaStream;
		const recordingStream = new MediaStream();
		this.stream = recordingStream;

		const videoTrack = screenMediaStream.getVideoTracks()[0];
		if (!videoTrack) {
			throw new Error("Video track is not available.");
		}

		recordingStream.addTrack(videoTrack);

		if (audio.microphoneEnabled) {
			await this.openMicrophone(audio.microphoneDeviceId);
		}

		const systemAudioIncluded = this.addAudioTracks(
			recordingStream,
			screenMediaStream.getAudioTracks()[0],
			this.microphoneStream?.getAudioTracks()[0],
		);
		return { videoTrack, systemAudioIncluded };
	}

	/** Opens the processed microphone for a browser recording; denied access records without it. */
	private async openMicrophone(microphoneDeviceId: string | undefined) {
		try {
			this.microphoneStream = await navigator.mediaDevices.getUserMedia(
				createProcessedMicrophoneConstraints(microphoneDeviceId, this.labConfig.profile),
			);
		} catch (audioError) {
			console.warn("Failed to get microphone access:", audioError);
			alert(
				"Microphone access was denied. Recording will continue without microphone audio.",
			);
			this.onMicrophoneDenied();
		}
	}

	/**
	 * Adds the system and microphone audio to `target`, mixed when both are present.
	 * Returns whether system audio is included.
	 */
	private addAudioTracks(
		target: MediaStream,
		systemAudioTrack: MediaStreamTrack | undefined,
		micAudioTrack: MediaStreamTrack | undefined,
	) {
		if (systemAudioTrack && micAudioTrack) {
			const context = new AudioContext({ sampleRate: 48000 });
			this.mixingContext = context;
			const systemSource = context.createMediaStreamSource(
				new MediaStream([systemAudioTrack]),
			);
			const micSource = context.createMediaStreamSource(new MediaStream([micAudioTrack]));
			const micGain = context.createGain();
			micGain.gain.value = MIC_GAIN_BOOST;
			const destination = context.createMediaStreamDestination();

			systemSource.connect(destination);
			micSource.connect(micGain).connect(destination);

			const mixedTrack = destination.stream.getAudioTracks()[0];
			if (mixedTrack) {
				target.addTrack(mixedTrack);
				return true;
			}
			return false;
		}
		if (systemAudioTrack) {
			target.addTrack(systemAudioTrack);
			return true;
		}
		if (micAudioTrack) {
			target.addTrack(micAudioTrack);
		}
		return false;
	}

	/** Stops the recording, screen and microphone streams. */
	stopTracks() {
		stopMediaStreamTracks(this.stream);
		this.stream = null;
		stopMediaStreamTracks(this.screenStream);
		this.screenStream = null;
		stopMediaStreamTracks(this.microphoneStream);
		this.microphoneStream = null;
	}

	closeMixingContext() {
		if (this.mixingContext) {
			this.mixingContext.close().catch(() => undefined);
			this.mixingContext = null;
		}
	}
}
