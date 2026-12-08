import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamExportBlobToTempFile } from "./exportPersistence";

const CHUNK_BYTES = 16 * 1024 * 1024;

const api = {
	openExportStream: vi.fn(),
	writeExportStreamChunk: vi.fn(),
	closeExportStream: vi.fn(),
};

beforeEach(() => {
	vi.resetAllMocks();
	api.openExportStream.mockResolvedValue({
		success: true,
		streamId: "s1",
		tempPath: "/tmp/e.mp4",
	});
	api.writeExportStreamChunk.mockResolvedValue({ success: true });
	api.closeExportStream.mockResolvedValue({ success: true, tempPath: "/tmp/e.mp4" });
	vi.stubGlobal("window", { electronAPI: api });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

// Failures here (disk full, the main process refusing a write) can't be produced by a real export.
describe("streamExportBlobToTempFile", () => {
	it("writes the blob in 16 MiB chunks at increasing positions and returns the temp path", async () => {
		const blob = new Blob([new Uint8Array(CHUNK_BYTES + 5)]);

		await expect(streamExportBlobToTempFile(blob, "mp4")).resolves.toBe("/tmp/e.mp4");

		expect(api.openExportStream).toHaveBeenCalledWith({ extension: "mp4" });
		expect(
			api.writeExportStreamChunk.mock.calls.map(([id, position, chunk]) => [
				id,
				position,
				chunk.byteLength,
			]),
		).toEqual([
			["s1", 0, CHUNK_BYTES],
			["s1", CHUNK_BYTES, 5],
		]);
		expect(api.closeExportStream).toHaveBeenCalledExactlyOnceWith("s1");
	});

	it("returns null without the stream bridge, so the caller can fall back", async () => {
		vi.stubGlobal("window", { electronAPI: { openExportStream: api.openExportStream } });

		await expect(streamExportBlobToTempFile(new Blob(["x"]), "mp4")).resolves.toBeNull();
		expect(api.openExportStream).not.toHaveBeenCalled();
	});

	it("fails with the main process's reason when the stream cannot be opened", async () => {
		api.openExportStream.mockResolvedValue({ success: false, error: "No space left" });
		await expect(streamExportBlobToTempFile(new Blob(["x"]), "mp4")).rejects.toThrow(
			"No space left",
		);

		api.openExportStream.mockResolvedValue({ success: true, streamId: "s1" });
		await expect(streamExportBlobToTempFile(new Blob(["x"]), "mp4")).rejects.toThrow(
			"Failed to open export stream",
		);
		expect(api.closeExportStream).not.toHaveBeenCalled();
	});

	it("aborts the stream and rethrows when a chunk write fails", async () => {
		api.writeExportStreamChunk.mockResolvedValue({ success: false, error: "EIO" });

		await expect(streamExportBlobToTempFile(new Blob(["x"]), "mp4")).rejects.toThrow("EIO");
		expect(api.closeExportStream).toHaveBeenCalledExactlyOnceWith("s1", { abort: true });
	});

	it("keeps the original error when the abort itself fails", async () => {
		api.closeExportStream
			.mockResolvedValueOnce({ success: false })
			.mockRejectedValueOnce(new Error("abort failed"));

		await expect(streamExportBlobToTempFile(new Blob(["x"]), "mp4")).rejects.toThrow(
			"Failed to close export stream",
		);
		expect(api.closeExportStream).toHaveBeenLastCalledWith("s1", { abort: true });
	});
});
