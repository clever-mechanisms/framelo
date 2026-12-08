import { describe, expect, it } from "vitest";
import {
	FreshRecordingAutoCaptions,
	resolveLocalWhisperModelReadiness,
} from "./freshRecordingAutoCaptions";

describe("FreshRecordingAutoCaptions", () => {
	it("tracks awaiting state and marks a recording handled at most once", () => {
		const tracker = new FreshRecordingAutoCaptions();
		expect(tracker.isAwaiting("file:///rec-1.mp4")).toBe(false);

		tracker.awaitRecording("file:///rec-1.mp4");
		expect(tracker.isAwaiting("file:///rec-1.mp4")).toBe(true);
		expect(tracker.isAwaiting("file:///rec-2.mp4")).toBe(false);

		tracker.markHandled("file:///rec-1.mp4");
		expect(tracker.isAwaiting("file:///rec-1.mp4")).toBe(false);

		// Re-awaiting the same path without resetting does not re-trigger.
		tracker.awaitRecording("file:///rec-1.mp4");
		expect(tracker.isAwaiting("file:///rec-1.mp4")).toBe(false);

		// Resetting for a new source allows awaiting again.
		tracker.resetSource();
		tracker.awaitRecording("file:///rec-1.mp4");
		expect(tracker.isAwaiting("file:///rec-1.mp4")).toBe(true);
	});
});

describe("resolveLocalWhisperModelReadiness", () => {
	it("waits as pending when the small model exists on disk before state hydrates", () => {
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: null,
				whisperModelDownloadStatus: "idle",
				smallModelStatus: { success: true, exists: true, path: "/models/ggml-small.bin" },
			}),
		).toBe("pending");
	});

	it("returns ready when the small model exists and whisperModelPath is set", () => {
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/models/ggml-small.bin",
				whisperModelDownloadStatus: "downloaded",
				smallModelStatus: { success: true, exists: true, path: "/models/ggml-small.bin" },
			}),
		).toBe("ready");
	});

	it("returns unavailable when no model is installed or the cached small model was deleted", () => {
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: null,
				whisperModelDownloadStatus: "idle",
				smallModelStatus: { success: true, exists: false, path: "/models/ggml-small.bin" },
			}),
		).toBe("unavailable");

		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/models/ggml-small.bin",
				whisperModelDownloadStatus: "downloaded",
				smallModelStatus: { success: true, exists: false, path: "/models/ggml-small.bin" },
			}),
		).toBe("unavailable");
	});

	it("returns ready when a custom local Whisper model path is configured", () => {
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/Users/dev/custom-ggml-medium.bin",
				whisperModelDownloadStatus: "idle",
				smallModelStatus: { success: true, exists: false, path: "/models/ggml-small.bin" },
			}),
		).toBe("ready");
	});

	it("handles 3-tier managed Whisper models, fallback hydration, and deleted tiers", () => {
		const catalog = [
			{ id: "small-q5_1", exists: false, path: "/models/ggml-small-q5_1.bin" },
			{
				id: "large-v3-turbo-q5_0",
				exists: true,
				path: "/models/ggml-large-v3-turbo-q5_0.bin",
			},
			{
				id: "large-v3-turbo-q8_0",
				exists: false,
				path: "/models/ggml-large-v3-turbo-q8_0.bin",
			},
		];
		const statusWithTurbo = {
			success: true,
			exists: true,
			path: "/models/ggml-large-v3-turbo-q5_0.bin",
			models: catalog,
			legacySmallModel: null,
		};

		// Hydrated installed tier is immediately ready.
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/models/ggml-large-v3-turbo-q5_0.bin",
				whisperModelDownloadStatus: "downloaded",
				smallModelStatus: statusWithTurbo,
			}),
		).toBe("ready");

		// Saved path points to a deleted managed tier while another tier is installed: wait for fallback hydration.
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/models/ggml-large-v3-turbo-q8_0.bin",
				whisperModelDownloadStatus: "downloaded",
				smallModelStatus: statusWithTurbo,
			}),
		).toBe("pending");

		// Saved path points to a deleted non-default managed tier when no managed tier is installed: unavailable.
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/models/ggml-large-v3-turbo-q8_0.bin",
				whisperModelDownloadStatus: "downloaded",
				smallModelStatus: {
					success: true,
					exists: false,
					path: "/models/ggml-large-v3-turbo-q5_0.bin",
					models: catalog.map((entry) => ({ ...entry, exists: false })),
					legacySmallModel: null,
				},
			}),
		).toBe("unavailable");

		// Custom user model file remains ready even when all managed tiers are absent.
		expect(
			resolveLocalWhisperModelReadiness({
				whisperModelPath: "/Users/dev/custom-large.bin",
				whisperModelDownloadStatus: "idle",
				smallModelStatus: {
					success: true,
					exists: false,
					path: "/models/ggml-large-v3-turbo-q5_0.bin",
					models: catalog.map((entry) => ({ ...entry, exists: false })),
					legacySmallModel: null,
				},
			}),
		).toBe("ready");
	});
});
