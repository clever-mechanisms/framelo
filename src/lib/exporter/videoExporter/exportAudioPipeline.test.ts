import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SCENE_SETTINGS } from "@/lib/scene/sceneSettings";
import { testRenderTimeline } from "@/lib/scene/testing/renderTimeline";
import { renderEditedAudioTrack } from "../audio/audioExport";
import { ExportAudioPipeline } from "./exportAudioPipeline";
import { ExportMetricsRecorder } from "./exportMetricsRecorder";
import { ExportProgressReporter, IDLE_ENCODE_QUEUE_STATS } from "./exportProgressReporter";
import { ExportRunState } from "./videoExporterConfig";

vi.mock("../audio/audioExport", async (importOriginal) => ({
	...(await importOriginal<typeof import("../audio/audioExport")>()),
	renderEditedAudioTrack: vi.fn(),
}));

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function createPipeline() {
	const run = new ExportRunState();
	const metrics = new ExportMetricsRecorder();
	const pipeline = new ExportAudioPipeline(
		{
			videoUrl: "file:///source.mp4",
			width: 320,
			height: 180,
			frameRate: 30,
			bitrate: 1_000_000,
			settings: DEFAULT_SCENE_SETTINGS,
			timeline: testRenderTimeline(),
		},
		run,
		metrics,
		new ExportProgressReporter(undefined, metrics, () => IDLE_ENCODE_QUEUE_STATS),
	);
	return {
		run,
		metrics,
		pipeline,
		access: pipeline as unknown as { nativeAudioPreparation: Promise<boolean> | null },
	};
}

describe("export audio cancellation", () => {
	it.each([
		"audio-render",
		"audio-buffer",
		"video-buffer",
	])("does not start FFmpeg after cancellation during %s", async (stage) => {
		const mux = vi.fn();
		vi.stubGlobal("window", { electronAPI: { muxExportedVideoAudio: mux } });
		const { run, pipeline } = createPipeline();
		const cancel = () => {
			run.cancelled = true;
			pipeline.cancel();
		};
		const audio = new Blob([], { type: "audio/wav" });
		vi.mocked(renderEditedAudioTrack).mockImplementation(async () => {
			if (stage === "audio-render") cancel();
			return audio;
		});
		vi.spyOn(audio, "arrayBuffer").mockImplementation(async () => {
			if (stage === "audio-buffer") cancel();
			return new ArrayBuffer(0);
		});
		const video = new Blob([], { type: "video/mp4" });
		vi.spyOn(video, "arrayBuffer").mockImplementation(async () => {
			if (stage === "video-buffer") cancel();
			return new ArrayBuffer(0);
		});
		await expect(
			pipeline.muxWithFfmpeg(
				{ mode: "buffer", blob: video },
				{ audioMode: "edited-track", strategy: "offline-render-fallback" },
			),
		).rejects.toThrow("Export cancelled");
		expect(mux).not.toHaveBeenCalled();
	});
});

describe("background native audio preparation", () => {
	it("falls back to finalize-time audio rendering when preparation fails", async () => {
		const { pipeline, access } = createPipeline();
		const failed = Promise.reject(new Error("ffmpeg failed"));
		failed.catch(() => undefined);
		access.nativeAudioPreparation = failed;

		await expect(pipeline.awaitNativePreparation()).resolves.toBe(false);
		expect(access.nativeAudioPreparation).toBeNull();
	});

	it("uses audio prepared while frames rendered", async () => {
		const { pipeline, access } = createPipeline();
		access.nativeAudioPreparation = Promise.resolve(true);

		await expect(pipeline.awaitNativePreparation()).resolves.toBe(true);
	});

	it("skips background preparation for plans without an edited mix", () => {
		const { pipeline, access } = createPipeline();
		const prepareAudio = vi.fn();
		vi.stubGlobal("window", { electronAPI: { nativeVideoExportPrepareAudio: prepareAudio } });

		pipeline.startNativePreparation("session-1", {
			audioMode: "copy-source",
			audioSourcePath: "/a.m4a",
		});

		expect(access.nativeAudioPreparation).toBeNull();
		expect(prepareAudio).not.toHaveBeenCalled();
	});

	it("asks main to prepare trimmed source audio while frames render", async () => {
		const { pipeline, metrics, access } = createPipeline();
		const prepareMuxAudio = vi.fn().mockResolvedValue({ success: true, prepared: true });
		vi.stubGlobal("window", {
			electronAPI: { nativeVideoExportPrepareMuxAudio: prepareMuxAudio },
		});
		metrics.effectiveDurationSec = 42;

		pipeline.startNativePreparation("session-2", {
			audioMode: "trim-source",
			audioSourcePath: "/rec.mp4",
			audioSourceCodec: "mp4a.40.2",
			trimSegments: [{ startMs: 1000, endMs: 43000 }],
		});

		expect(prepareMuxAudio).toHaveBeenCalledWith(
			"session-2",
			expect.objectContaining({
				audioMode: "trim-source",
				audioSourcePath: "/rec.mp4",
				audioSourceCodec: "mp4a.40.2",
				trimSegments: [{ startMs: 1000, endMs: 43000 }],
				outputDurationSec: 42,
			}),
		);
		await expect(access.nativeAudioPreparation).resolves.toBe(true);
	});

	it("keeps the plain stream-copy mux when main has nothing to prepare", async () => {
		const { pipeline } = createPipeline();
		vi.stubGlobal("window", {
			electronAPI: {
				nativeVideoExportPrepareMuxAudio: vi
					.fn()
					.mockResolvedValue({ success: true, prepared: false }),
			},
		});

		pipeline.startNativePreparation("session-3", {
			audioMode: "copy-source",
			audioSourcePath: "/rec.mp4",
			audioSourceCodec: "mp4a.40.2",
		});

		await expect(pipeline.awaitNativePreparation()).resolves.toBe(false);
	});

	it("falls back to finalize-time muxing when source audio preparation fails", async () => {
		const { pipeline } = createPipeline();
		vi.stubGlobal("window", {
			electronAPI: {
				nativeVideoExportPrepareMuxAudio: vi
					.fn()
					.mockResolvedValue({ success: false, error: "ffmpeg failed" }),
			},
		});

		pipeline.startNativePreparation("session-4", {
			audioMode: "trim-source",
			audioSourcePath: "/rec.mp4",
			trimSegments: [{ startMs: 0, endMs: 1000 }],
		});

		await expect(pipeline.awaitNativePreparation()).resolves.toBe(false);
	});
});
