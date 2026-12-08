export interface PendingExportSave {
	fileName: string;
	arrayBuffer?: ArrayBuffer;
	tempFilePath?: string;
	captionSidecar?: {
		format: "srt" | "vtt" | "both";
		cues: Array<{
			startMs: number;
			endMs: number;
			text: string;
		}>;
	};
}

const EXPORT_BLOB_STREAM_CHUNK_BYTES = 16 * 1024 * 1024;

type ExportStreamApi = Pick<
	Window["electronAPI"],
	"openExportStream" | "writeExportStreamChunk" | "closeExportStream"
>;

/** The bridge's export-stream calls, when this window has them. */
function getExportStreamApi(): ExportStreamApi | null {
	const api = typeof window === "undefined" ? undefined : window.electronAPI;
	return typeof api?.openExportStream === "function" &&
		typeof api.writeExportStreamChunk === "function" &&
		typeof api.closeExportStream === "function"
		? api
		: null;
}

function failUnless(ok: unknown, error: string | undefined, fallback: string): asserts ok {
	if (!ok) throw new Error(error || fallback);
}

async function writeBlobInChunks(api: ExportStreamApi, streamId: string, blob: Blob) {
	let position = 0;
	while (position < blob.size) {
		const chunk = blob.slice(position, position + EXPORT_BLOB_STREAM_CHUNK_BYTES);
		const chunkBuffer = await chunk.arrayBuffer();
		const writeResult = await api.writeExportStreamChunk(
			streamId,
			position,
			new Uint8Array(chunkBuffer),
		);
		failUnless(writeResult.success, writeResult.error, "Failed to write export stream chunk");
		position += chunkBuffer.byteLength;
	}
}

/**
 * Writes the blob to a main-process temp file in chunks; its path, or null without the
 * stream bridge. A failed write or close aborts the stream (removing the partial file) and
 * rethrows.
 */
export async function streamExportBlobToTempFile(
	blob: Blob,
	extension: string,
): Promise<string | null> {
	const api = getExportStreamApi();
	if (!api) {
		return null;
	}

	const openResult = await api.openExportStream({ extension });
	const { streamId } = openResult;
	failUnless(
		openResult.success && streamId && openResult.tempPath,
		openResult.error,
		"Failed to open export stream",
	);

	try {
		await writeBlobInChunks(api, streamId, blob);
		const closeResult = await api.closeExportStream(streamId);
		failUnless(
			closeResult.success && closeResult.tempPath,
			closeResult.error,
			"Failed to close export stream",
		);
		return closeResult.tempPath;
	} catch (error) {
		try {
			await api.closeExportStream(streamId, { abort: true });
		} catch {
			// Best-effort cleanup; preserve the original error.
		}
		throw error;
	}
}
export async function saveExportBlob(
	blob: Blob,
	fileName: string,
	outputPath: string | null = null,
	captionSidecar?: PendingExportSave["captionSidecar"],
) {
	const extension = fileName.split(".").pop()?.toLowerCase() || "bin";
	const hasExportStreamApi = getExportStreamApi() !== null;
	let streamError: unknown = null;

	try {
		const tempFilePath = await streamExportBlobToTempFile(blob, extension);
		if (tempFilePath) {
			return {
				saveResult: await window.electronAPI.finalizeExportedVideo({
					tempPath: tempFilePath,
					fileName,
					outputPath,
					captionSidecar,
				}),
				pendingSave: { fileName, tempFilePath, captionSidecar } satisfies PendingExportSave,
			};
		}
	} catch (error) {
		streamError = error;
		console.warn("[export] Temp-file blob save failed", error);
	}

	if (!canUseInMemoryExportSaveFallback({ blobSize: blob.size, extension, hasExportStreamApi })) {
		const message = describeBlockedInMemoryExportSave({ blobSize: blob.size, extension });
		console.error("[export] Refusing in-memory blob save fallback", {
			fileName,
			blobSize: blob.size,
			extension,
			hasExportStreamApi,
			streamError,
		});
		throw new Error(message);
	}

	console.warn("[export] Falling back to in-memory blob save", {
		fileName,
		blobSize: blob.size,
		extension,
		hasExportStreamApi,
	});
	const arrayBuffer = await blob.arrayBuffer();
	return {
		saveResult: outputPath
			? await window.electronAPI.writeExportedVideoToPath(
					arrayBuffer,
					outputPath,
					captionSidecar,
				)
			: await window.electronAPI.saveExportedVideo(arrayBuffer, fileName, captionSidecar),
		pendingSave: { fileName, arrayBuffer, captionSidecar } satisfies PendingExportSave,
	};
}

import {
	canUseInMemoryExportSaveFallback,
	describeBlockedInMemoryExportSave,
} from "@/lib/exporter/exportSavePolicy";
