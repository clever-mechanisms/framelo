export type BrowserMicrophoneProfile =
	| "processed"
	| "no-agc"
	| "no-echo"
	| "no-noise-suppression"
	| "raw";
const DEFAULT_BROWSER_MICROPHONE_PROFILE: BrowserMicrophoneProfile = "no-agc";
const BROWSER_MICROPHONE_PROFILES = new Set<BrowserMicrophoneProfile>([
	"processed",
	"no-agc",
	"no-echo",
	"no-noise-suppression",
	"raw",
]);

export type MicrophoneTrackSettingsSnapshot = Partial<
	Pick<
		MediaTrackSettings,
		| "autoGainControl"
		| "channelCount"
		| "deviceId"
		| "echoCancellation"
		| "groupId"
		| "noiseSuppression"
		| "sampleRate"
		| "sampleSize"
	>
> & {
	trackId?: string;
	trackLabel?: string;
	trackEnabled?: boolean;
	trackMuted?: boolean;
	trackReadyState?: MediaStreamTrackState;
};

export type MicrophoneAudioInputDeviceSnapshot = {
	deviceId: string;
	groupId?: string;
	label: string;
};

/** The audio lab's browser microphone profile (Preferences > Developer), loaded at mount. */
export type MicrophoneLabConfig = {
	profile: BrowserMicrophoneProfile;
	requestedProfile: string | null;
};

type MicrophoneAudioData = { close: () => void };
type MicrophoneTrackProcessor = {
	readable: ReadableStream<MicrophoneAudioData>;
};
type MicrophoneTrackProcessorConstructor = new (init: {
	track: MediaStreamTrack;
}) => MicrophoneTrackProcessor;

export function normalizeBrowserMicrophoneProfile(value?: string | null): BrowserMicrophoneProfile {
	const normalized = value?.trim().toLowerCase();
	return normalized && BROWSER_MICROPHONE_PROFILES.has(normalized as BrowserMicrophoneProfile)
		? (normalized as BrowserMicrophoneProfile)
		: DEFAULT_BROWSER_MICROPHONE_PROFILE;
}

export function createMicrophoneLabConfig(): MicrophoneLabConfig {
	return { profile: DEFAULT_BROWSER_MICROPHONE_PROFILE, requestedProfile: null };
}

/** Reads the audio lab's microphone profile into `config`. */
export async function loadMicrophoneLabConfig(config: MicrophoneLabConfig) {
	const result = await window.electronAPI.getRecordingAudioLabConfig();
	config.profile = normalizeBrowserMicrophoneProfile(result.browserMicrophoneProfile);
	config.requestedProfile = result.requestedBrowserMicrophoneProfile ?? null;
	console.info("Browser microphone profile:", config.profile);
}

export function createProcessedMicrophoneConstraints(
	microphoneDeviceId?: string,
	profile: BrowserMicrophoneProfile = DEFAULT_BROWSER_MICROPHONE_PROFILE,
): MediaStreamConstraints {
	const normalizedProfile = normalizeBrowserMicrophoneProfile(profile);
	const audio: MediaTrackConstraints = {
		echoCancellation: normalizedProfile !== "no-echo" && normalizedProfile !== "raw",
		noiseSuppression:
			normalizedProfile !== "no-noise-suppression" && normalizedProfile !== "raw",
		autoGainControl: normalizedProfile !== "no-agc" && normalizedProfile !== "raw",
		channelCount: { ideal: 1 },
		sampleRate: { ideal: 48000 },
	};

	if (microphoneDeviceId) {
		audio.deviceId = { exact: microphoneDeviceId };
	}

	return { audio, video: false };
}

/** MediaRecorder rebases audio to its first sample. Wait for microphone delivery
 * before measuring the sidecar offset so device startup is included in that offset.
 */
export async function waitForFirstMicrophoneSample(track: MediaStreamTrack, timeoutMs = 4000) {
	const Processor = (
		globalThis as { MediaStreamTrackProcessor?: MicrophoneTrackProcessorConstructor }
	).MediaStreamTrackProcessor;
	if (!Processor) return false;

	let processor: MicrophoneTrackProcessor;
	try {
		processor = new Processor({ track });
	} catch {
		return false;
	}

	const reader = processor.readable.getReader();
	let timeout: ReturnType<typeof setTimeout> | undefined;
	try {
		const result = await Promise.race([
			reader.read(),
			new Promise<null>((resolve) => {
				timeout = setTimeout(() => resolve(null), timeoutMs);
			}),
		]);
		if (result && !result.done && result.value) {
			result.value.close();
			return true;
		}
		return false;
	} catch {
		return false;
	} finally {
		if (timeout) clearTimeout(timeout);
		reader.releaseLock();
		void processor.readable.cancel().catch(() => undefined);
	}
}

export function createMicrophoneTrackSettingsSnapshot(
	stream: MediaStream,
): MicrophoneTrackSettingsSnapshot | null {
	const track = stream.getAudioTracks()[0];
	const settings = track?.getSettings?.();
	if (!track || !settings) {
		return null;
	}

	const snapshot: MicrophoneTrackSettingsSnapshot = {
		trackId: track.id,
		trackLabel: track.label,
		trackEnabled: track.enabled,
		trackMuted: track.muted,
		trackReadyState: track.readyState,
	};
	for (const key of [
		"autoGainControl",
		"channelCount",
		"deviceId",
		"echoCancellation",
		"groupId",
		"noiseSuppression",
		"sampleRate",
		"sampleSize",
	] as const) {
		const value = settings[key];
		if (value !== undefined) {
			snapshot[key] = value as never;
		}
	}

	return Object.keys(snapshot).length > 0 ? snapshot : null;
}

export async function createAudioInputDeviceSnapshot(): Promise<
	MicrophoneAudioInputDeviceSnapshot[] | null
> {
	if (typeof navigator.mediaDevices?.enumerateDevices !== "function") {
		return null;
	}

	const devices = await navigator.mediaDevices.enumerateDevices();
	const audioInputs = devices
		.filter((device) => device.kind === "audioinput")
		.map((device) => ({
			deviceId: device.deviceId,
			...(device.groupId ? { groupId: device.groupId } : {}),
			label: device.label,
		}));

	return audioInputs.length > 0 ? audioInputs : null;
}
