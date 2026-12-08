import { persistRecordingSessionManifest } from "../project/session";
import { withNativeWebcam } from "./nativeWebcam";

/** Persist before returning from native finalization: the HUD may already be gone. */
export async function finalizeNativeWebcamSession<T extends { success: boolean; path?: string }>(
	stored: T,
	output: string,
) {
	const result = withNativeWebcam(stored, output);
	if (result.success && result.path && "webcamPath" in result) {
		try {
			await persistRecordingSessionManifest({
				videoPath: result.path,
				webcamPath: result.webcamPath,
				timeOffsetMs: result.webcamTimeOffsetMs,
			});
		} catch (error) {
			// Keep the completed media and return its metadata for a surviving renderer.
			console.warn("Failed to persist native webcam session:", error);
		}
	}
	return result;
}
