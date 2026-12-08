import { hasOpenExportStreams } from "./exportStream";
import { nativeVideoExportSessions } from "./native-video";

/** Whether an export is writing right now (a native encode session or an open export stream). */
export function isExportInProgress(): boolean {
	return nativeVideoExportSessions.size > 0 || hasOpenExportStreams();
}
