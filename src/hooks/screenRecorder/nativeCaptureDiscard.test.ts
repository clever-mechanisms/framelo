import { describe, expect, it, vi } from "vitest";
import { stopAndDiscardNativeCapture } from "./nativeCaptureDiscard";

describe("stopAndDiscardNativeCapture", () => {
	it("deletes the partial recording after a successful warm-start stop", async () => {
		const deleteRecordingFile = vi.fn().mockResolvedValue(undefined);

		await expect(
			stopAndDiscardNativeCapture({
				stopNativeScreenRecording: vi.fn().mockResolvedValue({
					success: true,
					path: "C:\\Framelo\\warm-start.mp4",
				}),
				deleteRecordingFile,
			}),
		).resolves.toEqual({
			stopSucceeded: true,
			deleteSucceeded: true,
			path: "C:\\Framelo\\warm-start.mp4",
		});
		expect(deleteRecordingFile).toHaveBeenCalledWith("C:\\Framelo\\warm-start.mp4");
	});

	it("also deletes the webcam file the capture helper recorded", async () => {
		const deleteRecordingFile = vi.fn().mockResolvedValue(undefined);

		await stopAndDiscardNativeCapture({
			stopNativeScreenRecording: vi.fn().mockResolvedValue({
				success: true,
				path: "/rec/recording-1.mp4",
				webcamPath: "/rec/recording-1-webcam.mp4",
				webcamTimeOffsetMs: 40,
			}),
			deleteRecordingFile,
		});

		expect(deleteRecordingFile).toHaveBeenCalledWith("/rec/recording-1-webcam.mp4");
		expect(deleteRecordingFile).toHaveBeenCalledWith("/rec/recording-1.mp4");
	});

	it("reports an unsuccessful stop without deleting or confirming cleanup", async () => {
		const deleteRecordingFile = vi.fn();

		await expect(
			stopAndDiscardNativeCapture({
				stopNativeScreenRecording: vi.fn().mockResolvedValue({
					success: false,
					error: "helper still running",
				}),
				deleteRecordingFile,
			}),
		).resolves.toEqual({
			stopSucceeded: false,
			deleteSucceeded: false,
			error: "helper still running",
		});
		expect(deleteRecordingFile).not.toHaveBeenCalled();
	});

	it("keeps the stopped path available when deletion fails so cleanup can retry", async () => {
		const deleteError = new Error("file locked");

		await expect(
			stopAndDiscardNativeCapture({
				stopNativeScreenRecording: vi.fn().mockResolvedValue({
					success: true,
					path: "C:\\Framelo\\warm-start.mp4",
				}),
				deleteRecordingFile: vi.fn().mockRejectedValue(deleteError),
			}),
		).resolves.toEqual({
			stopSucceeded: true,
			deleteSucceeded: false,
			path: "C:\\Framelo\\warm-start.mp4",
			error: deleteError,
		});
	});
});
