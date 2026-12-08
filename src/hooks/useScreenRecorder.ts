import { useCallback, useEffect, useRef, useState } from "react";
import { IDLE_RECORDER_STATUS, recorderFlags } from "./screenRecorder/recorderPhase";
import { RecorderSession } from "./screenRecorder/recorderSession";
import { preparePermissions } from "./screenRecorder/recordingStartFlow";
import { useRecordingPreferences } from "./screenRecorder/useRecordingPreferences";

type UseScreenRecorderReturn = {
	recording: boolean;
	paused: boolean;
	finalizing: boolean;
	/** A start is in flight (permissions, capture helper launch) before countdown or recording. */
	starting: boolean;
	countdownActive: boolean;
	toggleRecording: () => void;
	pauseRecording: () => void;
	resumeRecording: () => void;
	cancelRecording: () => Promise<void>;
	restartRecording: () => Promise<void>;
	cancelRecordingStart: () => Promise<boolean>;
	preparePermissions: () => Promise<boolean>;
	microphoneEnabled: boolean;
	setMicrophoneEnabled: (enabled: boolean) => void;
	microphoneDeviceId: string | undefined;
	setMicrophoneDeviceId: (deviceId: string | undefined) => void;
	systemAudioEnabled: boolean;
	setSystemAudioEnabled: (enabled: boolean) => void;
	webcamEnabled: boolean;
	setWebcamEnabled: (enabled: boolean) => void;
	webcamDeviceId: string | undefined;
	setWebcamDeviceId: (deviceId: string | undefined) => void;
	countdownDelay: number;
	setCountdownDelay: (delay: number) => void;
};

/**
 * The recorder bar's recording state and controls. The capture itself lives in a
 * {@link RecorderSession} (one per bar); this hook mirrors its state into React.
 */
export function useScreenRecorder(): UseScreenRecorderReturn {
	const [status, setStatus] = useState(IDLE_RECORDER_STATUS);
	const [paused, setPaused] = useState(false);
	const { recording, starting, countdownActive, finalizing } = recorderFlags(status);
	const preferences = useRecordingPreferences();
	const {
		labConfig,
		setMicrophoneEnabledWithoutSaving,
		microphoneEnabled,
		microphoneDeviceId,
		systemAudioEnabled,
		webcamEnabled,
		webcamDeviceId,
		countdownDelay,
	} = preferences;
	const [session] = useState(
		() =>
			new RecorderSession(
				{ setStatus, setPaused, setMicrophoneEnabledWithoutSaving },
				labConfig,
			),
	);

	useEffect(() => session.listen(), [session]);

	// A start keeps the setup it began with.
	const startRecording = () =>
		session.startFlow.start({
			countdownDelay,
			microphoneEnabled,
			microphoneDeviceId,
			systemAudioEnabled,
			webcamEnabled,
			webcamDeviceId,
		});

	const cancelRecordingStart = useCallback(() => session.startFlow.cancel(), [session]);

	const pauseRecording = useCallback(() => {
		if (!recording || paused) return;
		session.pause();
	}, [paused, recording, session]);

	const resumeRecording = useCallback(() => {
		if (!recording || !paused) return;
		session.resume();
	}, [paused, recording, session]);

	/** Discards the take. Resolves once the capture is stopped and cleaned up. */
	const cancelRecording = useCallback(() => session.cancel(recording), [recording, session]);

	const startRecordingRef = useRef(startRecording);
	startRecordingRef.current = startRecording;
	const restartInFlight = useRef(false);
	/** Discards the current take and starts a new one with the same setup. */
	const restartRecording = useCallback(async () => {
		if (!session.recordingActive || restartInFlight.current) return;
		restartInFlight.current = true;
		try {
			await cancelRecording();
			// Let the cancelled state render before the new start reads it.
			await new Promise((resolve) => setTimeout(resolve, 0));
			await startRecordingRef.current();
		} finally {
			restartInFlight.current = false;
		}
	}, [cancelRecording, session]);

	const toggleRecording = () => {
		if (starting || countdownActive || finalizing) {
			return;
		}

		if (recording) {
			session.stop();
			return;
		}

		// startRecording reports its own failures; this only keeps a rejection from going unhandled.
		startRecording().catch((error) => console.error("Failed to start recording:", error));
	};

	return {
		recording,
		paused,
		finalizing,
		starting,
		countdownActive,
		toggleRecording,
		pauseRecording,
		resumeRecording,
		cancelRecording,
		restartRecording,
		cancelRecordingStart,
		preparePermissions,
		microphoneEnabled,
		setMicrophoneEnabled: preferences.setMicrophoneEnabled,
		microphoneDeviceId,
		setMicrophoneDeviceId: preferences.setMicrophoneDeviceId,
		systemAudioEnabled,
		setSystemAudioEnabled: preferences.setSystemAudioEnabled,
		webcamEnabled,
		setWebcamEnabled: preferences.setWebcamEnabled,
		webcamDeviceId,
		setWebcamDeviceId: preferences.setWebcamDeviceId,
		countdownDelay,
		setCountdownDelay: preferences.setCountdownDelay,
	};
}
