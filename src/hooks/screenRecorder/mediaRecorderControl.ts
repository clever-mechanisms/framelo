export const RECORDER_TIMESLICE_MS = 250;
export const RECORDING_FILE_PREFIX = "recording-";

export function stopMediaStreamTracks(stream: MediaStream | null | undefined) {
	stream?.getTracks().forEach((track) => track.stop());
}

/**
 * Safely stops an active MediaRecorder if it is currently recording or paused.
 *
 * @param recorder - The MediaRecorder instance (or compatible object) to stop.
 * @returns `true` if the recorder was actively stopped, otherwise `false`.
 */
export function stopActiveMediaRecorder(
	recorder: Pick<MediaRecorder, "state" | "stop"> | null | undefined,
): boolean {
	if (!recorder) return false;
	if (recorder.state === "recording" || recorder.state === "paused") {
		try {
			recorder.stop();
			return true;
		} catch {
			return false;
		}
	}
	return false;
}

/**
 * Resolves once an active MediaRecorder has fired `stop` (its `onstop` cleanup has
 * run), or right away when it is missing or already inactive. Gives up after
 * `timeoutMs` so a recorder that never stops cannot block a restart.
 */
export function waitForMediaRecorderStop(
	recorder:
		| (Pick<MediaRecorder, "state"> & Partial<Pick<MediaRecorder, "addEventListener">>)
		| null
		| undefined,
	timeoutMs = 2000,
): Promise<void> {
	if (
		!recorder ||
		recorder.state === "inactive" ||
		typeof recorder.addEventListener !== "function"
	) {
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, timeoutMs);
		recorder.addEventListener?.(
			"stop",
			() => {
				clearTimeout(timer);
				resolve();
			},
			{ once: true },
		);
	});
}
