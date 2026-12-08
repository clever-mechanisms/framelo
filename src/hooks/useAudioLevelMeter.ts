import { useEffect, useRef, useState } from "react";

export interface AudioLevelMeterOptions {
	enabled: boolean;
	deviceId?: string;
	smoothingFactor?: number;
}

/** ~15Hz is plenty for a level bar and avoids a React render every frame. */
const LEVEL_UPDATE_INTERVAL_MS = 66;
/** Changes below this (on the 0-100 scale) are not visible in the meter. */
const LEVEL_MIN_CHANGE = 1;

export function shouldPublishAudioLevel(
	previousLevel: number,
	nextLevel: number,
	elapsedMs: number,
): boolean {
	return (
		elapsedMs >= LEVEL_UPDATE_INTERVAL_MS &&
		Math.abs(nextLevel - previousLevel) >= LEVEL_MIN_CHANGE
	);
}

export interface MicrophoneAnalyser {
	analyser: AnalyserNode;
	stream: MediaStream;
	/** Stops the capture and closes the AudioContext. */
	release: () => void;
}

/**
 * Opens `deviceId` (the default input when absent) into an AnalyserNode.
 * Resolves null, after releasing what it opened, when `isCancelled()` turns
 * true while it waits (unmount or device change); throws, also after
 * releasing, when the device cannot be opened.
 */
export async function openMicrophoneAnalyser({
	deviceId,
	audio,
	fftSize = 256,
	smoothingTimeConstant = 0.8,
	isCancelled,
}: {
	deviceId?: string;
	/** Extra track constraints, such as turning audio processing off. */
	audio?: MediaTrackConstraints;
	fftSize?: number;
	smoothingTimeConstant?: number;
	isCancelled: () => boolean;
}): Promise<MicrophoneAnalyser | null> {
	let stream: MediaStream | null = null;
	let audioContext: AudioContext | null = null;
	const release = () => {
		stream?.getTracks().forEach((track) => track.stop());
		audioContext?.close().catch(() => undefined);
	};

	try {
		stream = await navigator.mediaDevices.getUserMedia({
			audio: deviceId ? { ...audio, deviceId: { exact: deviceId } } : (audio ?? true),
			video: false,
		});
		if (isCancelled()) {
			release();
			return null;
		}

		audioContext = new AudioContext();
		if (audioContext.state === "suspended") {
			await audioContext.resume();
		}
		if (isCancelled()) {
			release();
			return null;
		}

		const analyser = audioContext.createAnalyser();
		analyser.fftSize = fftSize;
		analyser.smoothingTimeConstant = smoothingTimeConstant;
		audioContext.createMediaStreamSource(stream).connect(analyser);
		return { analyser, stream, release };
	} catch (error) {
		release();
		throw error;
	}
}

export function useAudioLevelMeter(options: AudioLevelMeterOptions) {
	const [level, setLevel] = useState(0);
	const releaseRef = useRef<(() => void) | null>(null);
	const animationFrameRef = useRef<number | null>(null);

	useEffect(() => {
		const cleanup = () => {
			if (animationFrameRef.current) {
				cancelAnimationFrame(animationFrameRef.current);
				animationFrameRef.current = null;
			}
			releaseRef.current?.();
			releaseRef.current = null;
		};

		if (!options.enabled) {
			cleanup();
			setLevel(0);
			return cleanup;
		}

		let mounted = true;

		const startMonitoring = async () => {
			try {
				const microphone = await openMicrophoneAnalyser({
					deviceId: options.deviceId,
					smoothingTimeConstant: options.smoothingFactor ?? 0.8,
					isCancelled: () => !mounted,
				});
				if (!microphone) return;
				releaseRef.current = microphone.release;
				const { analyser } = microphone;

				const dataArray = new Uint8Array(analyser.frequencyBinCount);
				let publishedLevel = 0;
				let lastPublishedAt = 0;

				const updateLevel = (timestamp: number) => {
					if (!mounted) return;

					analyser.getByteFrequencyData(dataArray);

					let sum = 0;
					for (const value of dataArray) {
						sum += value * value;
					}

					const rms = Math.sqrt(sum / dataArray.length);
					const normalizedLevel = Math.min(100, (rms / 255) * 100 * 2);
					if (
						shouldPublishAudioLevel(
							publishedLevel,
							normalizedLevel,
							timestamp - lastPublishedAt,
						)
					) {
						publishedLevel = normalizedLevel;
						lastPublishedAt = timestamp;
						setLevel(normalizedLevel);
					}
					animationFrameRef.current = requestAnimationFrame(updateLevel);
				};

				animationFrameRef.current = requestAnimationFrame(updateLevel);
			} catch (error) {
				console.error("Error starting audio level monitoring:", error);
				if (mounted) {
					setLevel(0);
				}
			}
		};

		void startMonitoring();

		return () => {
			mounted = false;
			cleanup();
		};
	}, [options.deviceId, options.enabled, options.smoothingFactor]);

	return { level };
}
