import { type Dispatch, type SetStateAction, useState } from "react";

/** A device picker's view: the devices, the selected one, and whether they are loading. */
interface MediaDeviceList<T> {
	devices: T[];
	selectedDeviceId: string;
	setSelectedDeviceId: Dispatch<SetStateAction<string>>;
	isLoading: boolean;
	error: string | null;
}

/** State for a device picker, plus the setters its loader uses. */
export function useMediaDeviceListState<T>() {
	const [devices, setDevices] = useState<T[]>([]);
	const [selectedDeviceId, setSelectedDeviceId] = useState<string>("default");
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const list: MediaDeviceList<T> = {
		devices,
		selectedDeviceId,
		setSelectedDeviceId,
		isLoading,
		error,
	};
	return { list, setDevices, setSelectedDeviceId, setIsLoading, setError };
}

/** Runs `load` now and again on every `devicechange`, until the returned function is called. */
export function watchMediaDevices(load: () => Promise<void>): () => void {
	void load();

	const handleDeviceChange = () => {
		void load();
	};

	navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange);

	return () => {
		navigator.mediaDevices.removeEventListener("devicechange", handleDeviceChange);
	};
}
