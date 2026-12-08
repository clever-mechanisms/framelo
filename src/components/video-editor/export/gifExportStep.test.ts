import { describe, expect, it, vi } from "vitest";
import type { ExportProgress } from "@/lib/exporter";
import { convertRenderedExportToGif, resolveGifConversionProgress } from "./gifExportStep";

function createApi(
	conversion:
		| { success: true; tempPath: string }
		| { success: false; canceled?: boolean; error: string },
) {
	let listener: ((payload: { jobId: string; progress: number }) => void) | null = null;
	const unsubscribe = vi.fn(() => {
		listener = null;
	});
	const api = {
		convertExportToGif: vi.fn(async (payload: { jobId: string }) => {
			listener?.({ jobId: "someone-else", progress: 0.9 });
			listener?.({ jobId: payload.jobId, progress: 0.5 });
			return conversion;
		}),
		cancelExportGifConversion: vi.fn(async () => ({ success: true })),
		onExportGifProgress: vi.fn(
			(callback: (payload: { jobId: string; progress: number }) => void) => {
				listener = callback;
				return unsubscribe;
			},
		),
	};
	return { api, unsubscribe };
}

describe("convertRenderedExportToGif", () => {
	it("converts the rendered MP4 temp and reports only its own progress", async () => {
		const { api, unsubscribe } = createApi({ success: true, tempPath: "/tmp/a/out.gif" });
		const progress: number[] = [];
		const setCanceler = vi.fn();
		const result = await convertRenderedExportToGif({
			result: {
				success: true,
				tempFilePath: "/tmp/a/render.mp4",
				metrics: { totalElapsedMs: 5 } as never,
			},
			frameRate: 15,
			onProgress: (value) => progress.push(value),
			setCanceler,
			api,
		});

		expect(result).toEqual({
			success: true,
			tempFilePath: "/tmp/a/out.gif",
			metrics: { totalElapsedMs: 5 },
		});
		expect(api.convertExportToGif).toHaveBeenCalledWith(
			expect.objectContaining({ tempPath: "/tmp/a/render.mp4", frameRate: 15 }),
		);
		expect(progress).toEqual([0, 0.5]);
		expect(unsubscribe).toHaveBeenCalledOnce();

		// Cancel from the export sheet stops this conversion job.
		setCanceler.mock.calls[0][0].cancel();
		const { jobId } = api.convertExportToGif.mock.calls[0][0];
		expect(api.cancelExportGifConversion).toHaveBeenCalledWith(jobId);
	});

	it("streams a blob result to a temp MP4 first", async () => {
		const { api } = createApi({ success: true, tempPath: "/tmp/b/out.gif" });
		const streamBlobToTempFile = vi.fn(async () => "/tmp/b/blob.mp4");
		const blob = new Blob(["mp4"]);
		await convertRenderedExportToGif({
			result: { success: true, blob },
			frameRate: 10,
			onProgress: () => undefined,
			setCanceler: () => undefined,
			api,
			streamBlobToTempFile,
		});
		expect(streamBlobToTempFile).toHaveBeenCalledWith(blob, "mp4");
		expect(api.convertExportToGif).toHaveBeenCalledWith(
			expect.objectContaining({ tempPath: "/tmp/b/blob.mp4", frameRate: 10 }),
		);
	});

	it("drops the MP4 instead of converting when Cancel landed while the blob was written", async () => {
		const { api } = createApi({ success: true, tempPath: "/tmp/never.gif" });
		const discardExportedTemp = vi.fn(async () => ({ success: true }));
		const setCanceler = vi.fn();
		let cancelled = false;
		const result = await convertRenderedExportToGif({
			result: { success: true, blob: new Blob(["mp4"]) },
			frameRate: 15,
			onProgress: () => undefined,
			setCanceler,
			isCancelled: () => cancelled,
			api: { ...api, discardExportedTemp },
			streamBlobToTempFile: async () => {
				cancelled = true;
				return "/tmp/d/blob.mp4";
			},
		});
		expect(result.success).toBe(false);
		expect(discardExportedTemp).toHaveBeenCalledWith("/tmp/d/blob.mp4");
		expect(api.convertExportToGif).not.toHaveBeenCalled();
		// The cancelled run must not take over the Cancel handle of a newer export.
		expect(setCanceler).not.toHaveBeenCalled();
	});

	it("passes a failed render through without converting", async () => {
		const { api } = createApi({ success: true, tempPath: "/tmp/never.gif" });
		const failed = { success: false, error: "decoder died" };
		expect(
			await convertRenderedExportToGif({
				result: failed,
				frameRate: 15,
				onProgress: () => undefined,
				setCanceler: () => undefined,
				api,
			}),
		).toBe(failed);
		expect(api.convertExportToGif).not.toHaveBeenCalled();
	});

	it("turns a conversion failure into a failed export and still unsubscribes", async () => {
		const { api, unsubscribe } = createApi({ success: false, error: "FFmpeg exploded" });
		const result = await convertRenderedExportToGif({
			result: { success: true, tempFilePath: "/tmp/c/render.mp4" },
			frameRate: 15,
			onProgress: () => undefined,
			setCanceler: () => undefined,
			api,
		});
		expect(result).toMatchObject({ success: false, error: "FFmpeg exploded" });
		expect(unsubscribe).toHaveBeenCalledOnce();
	});

	it("fails when the render produced nothing to convert", async () => {
		const { api } = createApi({ success: true, tempPath: "/tmp/never.gif" });
		const result = await convertRenderedExportToGif({
			result: { success: true },
			frameRate: 15,
			onProgress: () => undefined,
			setCanceler: () => undefined,
			api,
		});
		expect(result.success).toBe(false);
		expect(api.convertExportToGif).not.toHaveBeenCalled();
	});
});

describe("resolveGifConversionProgress", () => {
	it("switches to the GIF phase and keeps the renderer labels", () => {
		const previous: ExportProgress = {
			currentFrame: 90,
			totalFrames: 90,
			percentage: 100,
			estimatedTimeRemaining: 0,
			renderBackend: "webgpu",
			encodeBackend: "ffmpeg",
			phase: "finalizing",
		};
		expect(resolveGifConversionProgress(previous, 0.4567)).toMatchObject({
			phase: "gif",
			percentage: 45.7,
			renderProgress: 45.7,
			totalFrames: 90,
			renderBackend: "webgpu",
			encodeBackend: "ffmpeg",
		});
		expect(resolveGifConversionProgress(null, 2).percentage).toBe(100);
		expect(resolveGifConversionProgress(null, -1).percentage).toBe(0);
	});
});
