/** The recording (and webcam) FRAMELO_DEV_OPEN_RECORDING_* opens as if it was just recorded. */
export type DevOpenRecordingConfig = {
	inputPath: string | null;
	webcamInputPath: string | null;
};

export function getDevOpenRecordingConfig(search: string): DevOpenRecordingConfig {
	const params = new URLSearchParams(search);
	return {
		inputPath: params.get("devOpenInput"),
		webcamInputPath: params.get("devOpenWebcam"),
	};
}
