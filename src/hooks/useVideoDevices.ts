import { useEffect } from "react";
import { useMediaDeviceListState, watchMediaDevices } from "./mediaDeviceList";

export interface VideoDevice {
	deviceId: string;
	label: string;
	groupId: string;
}

/** The camera to select: the current one when it is still present, else the first one. */
function pickCameraDeviceId(videoInputs: VideoDevice[], currentDeviceId: string): string {
	if (currentDeviceId === "default" && videoInputs.length > 0) {
		return videoInputs[0].deviceId;
	}

	if (
		currentDeviceId !== "default" &&
		videoInputs.some((device) => device.deviceId === currentDeviceId)
	) {
		return currentDeviceId;
	}

	return videoInputs[0]?.deviceId ?? "default";
}

export function useVideoDevices(enabled: boolean = true) {
	const { list, setDevices, setSelectedDeviceId, setIsLoading, setError } =
		useMediaDeviceListState<VideoDevice>();

	useEffect(() => {
		if (!enabled) {
			return;
		}

		let mounted = true;
		let activeLoadId = 0;

		const loadDevices = async () => {
			const loadId = ++activeLoadId;

			try {
				if (mounted && loadId === activeLoadId) {
					setIsLoading(true);
					setError(null);
				}

				const allDevices = await navigator.mediaDevices.enumerateDevices();
				const videoInputs = allDevices
					.filter((device) => device.kind === "videoinput")
					.map((device, index) => ({
						deviceId: device.deviceId,
						label: device.label || `Camera ${index + 1}`,
						groupId: device.groupId,
					}));

				if (mounted && loadId === activeLoadId) {
					setDevices(videoInputs);
					setSelectedDeviceId((currentDeviceId) =>
						pickCameraDeviceId(videoInputs, currentDeviceId),
					);
				}
			} catch (error) {
				if (mounted && loadId === activeLoadId) {
					const message =
						error instanceof Error
							? error.message
							: "Failed to enumerate video devices";
					setError(message);
					console.error("Error loading video devices:", error);
				}
			} finally {
				if (mounted && loadId === activeLoadId) {
					setIsLoading(false);
				}
			}
		};

		const stopWatching = watchMediaDevices(loadDevices);

		return () => {
			mounted = false;
			stopWatching();
		};
	}, [enabled, setDevices, setSelectedDeviceId, setIsLoading, setError]);

	return list;
}
