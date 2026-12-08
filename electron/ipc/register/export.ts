import * as ipc from "../../ipcCore/typedIpc";
import { isTempPathSafe } from "../export/exportFiles";
import { closeExportStream, openExportStream, writeToExportStream } from "../export/exportStream";
import { registerGifExportHandlers } from "../export/gifConversion";
import { registerExportAudioMuxHandlers } from "./exportAudioMux";
import { registerNativeVideoExportHandlers } from "./exportNativeVideo";
import { registerExportSaveHandlers } from "./exportSave";

/** Streams a renderer-encoded export into an app-managed temp file. */
function registerExportStreamHandlers() {
	ipc.handle("export-stream-open", async (_event, options?: { extension?: string }) => {
		try {
			const result = await openExportStream(options);
			return { success: true, streamId: result.streamId, tempPath: result.tempPath };
		} catch (error) {
			return { success: false, error: String(error) };
		}
	});

	ipc.handle(
		"export-stream-write",
		async (_event, streamId: string, position: number, chunk: Uint8Array) => {
			try {
				await writeToExportStream(streamId, position, chunk);
				return { success: true };
			} catch (error) {
				return { success: false, error: String(error) };
			}
		},
	);

	ipc.handle(
		"export-stream-close",
		async (_event, streamId: string, options?: { abort?: boolean }) => {
			try {
				const result = await closeExportStream(streamId, options);
				return {
					success: true,
					tempPath: result.tempPath,
					bytesWritten: result.bytesWritten,
				};
			} catch (error) {
				return { success: false, error: String(error) };
			}
		},
	);
}

export function registerExportHandlers() {
	registerGifExportHandlers({ isTempPathSafe });
	registerNativeVideoExportHandlers();
	registerExportAudioMuxHandlers();
	registerExportStreamHandlers();
	registerExportSaveHandlers();
}
