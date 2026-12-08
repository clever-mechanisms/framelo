import { useEffect } from "react";
import { useMediaDeviceListState, watchMediaDevices } from "./mediaDeviceList";
import { stopMediaStreamTracks } from "./screenRecorder/mediaRecorderControl";

export interface MicrophoneDevice {
	deviceId: string;
	label: string;
	groupId: string;
}

let hasRequestedMicrophoneLabels = false;

function toMicrophoneDevices(allDevices: MediaDeviceInfo[]): MicrophoneDevice[] {
	return allDevices
		.filter((device) => device.kind === "audioinput")
		.map((device) => ({
			deviceId: device.deviceId,
			label: device.label || `Microphone ${device.deviceId.slice(0, 8)}`,
			groupId: device.groupId,
		}));
}

/**
 * The media devices, with microphone names: macOS leaves every microphone unnamed until the app
 * may use one, so the first time that happens Framelo asks for the microphone once. Denied
 * access keeps the unnamed list.
 */
async function enumerateNamedDevices(): Promise<MediaDeviceInfo[]> {
	const devices = await navigator.mediaDevices.enumerateDevices();
	const microphones = devices.filter((device) => device.kind === "audioinput");
	const unnamed = microphones.length > 0 && microphones.every((device) => !device.label.trim());
	if (!unnamed || hasRequestedMicrophoneLabels) return devices;
	hasRequestedMicrophoneLabels = true;
	let permissionStream: MediaStream | null = null;
	try {
		permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
		return await navigator.mediaDevices.enumerateDevices();
	} catch (error) {
		console.warn("Microphone names need microphone access:", error);
		return devices;
	} finally {
		stopMediaStreamTracks(permissionStream);
	}
}

/**
 * The microphone to select: the preferred one when present, else the current one when
 * it is still present, else the first non-default device.
 */
function pickMicrophoneDeviceId(
	audioInputs: MicrophoneDevice[],
	preferredDeviceId: string | undefined,
	currentDeviceId: string,
): string {
	const normalizedPreferredDeviceId = preferredDeviceId ?? "default";
	if (audioInputs.some((device) => device.deviceId === normalizedPreferredDeviceId)) {
		return normalizedPreferredDeviceId;
	}

	if (
		currentDeviceId !== "default" &&
		audioInputs.some((device) => device.deviceId === currentDeviceId)
	) {
		return currentDeviceId;
	}

	return (
		audioInputs.find((device) => device.deviceId !== "default")?.deviceId ??
		audioInputs[0]?.deviceId ??
		"default"
	);
}

export function useMicrophoneDevices(enabled: boolean = true, preferredDeviceId?: string) {
	const { list, setDevices, setSelectedDeviceId, setIsLoading, setError } =
		useMediaDeviceListState<MicrophoneDevice>();

	useEffect(() => {
		if (!enabled) {
			return;
		}

		let mounted = true;

		const loadDevices = async () => {
			try {
				setIsLoading(true);
				setError(null);
				const audioInputs = toMicrophoneDevices(await enumerateNamedDevices());
				if (mounted) {
					setDevices(audioInputs);
					setSelectedDeviceId((currentDeviceId) =>
						pickMicrophoneDeviceId(audioInputs, preferredDeviceId, currentDeviceId),
					);
					setIsLoading(false);
				}
			} catch (error) {
				if (mounted) {
					const message =
						error instanceof Error
							? error.message
							: "Failed to enumerate audio devices";
					setError(message);
					setIsLoading(false);
					console.error("Error loading microphone devices:", error);
				}
			}
		};

		const stopWatching = watchMediaDevices(loadDevices);

		return () => {
			mounted = false;
			stopWatching();
		};
	}, [enabled, preferredDeviceId, setDevices, setSelectedDeviceId, setIsLoading, setError]);

	return list;
}
