import { afterEach, describe, expect, it, vi } from "vitest";

import {
	type OfflineAudioSources,
	type PreparedOfflineRender,
	softLimitOfflineMixPeaksInPlace,
} from "../audioProcessorShared";
import { AacTranscoder } from "./aacTranscoder";
import { AudioDecodeSource } from "./audioDecodeSource";
import { muxExportAudio, renderEditedAudioTrack } from "./audioExport";
import { AudioExportJob } from "./audioExportJob";
import { OfflineAudioMixer } from "./offlineMixer";

function sources(
	sourceAudioFallbackPaths: string[],
	sourceAudioFallbackStartDelayMsByPath?: Record<string, number>,
): OfflineAudioSources {
	return {
		trimRegions: [],
		speedRegions: [],
		audioRegions: [],
		sourceAudioFallbackPaths,
		sourceAudioFallbackStartDelayMsByPath,
	};
}

function createMixer(job = new AudioExportJob()) {
	return new OfflineAudioMixer(job, new AudioDecodeSource(job));
}

/** Spies on the offline render (prepare + encode) without rendering anything. */
function stubOfflineRender() {
	const prepare = vi
		.spyOn(OfflineAudioMixer.prototype, "prepareOfflineRender")
		.mockResolvedValue({} as PreparedOfflineRender);
	const encode = vi.spyOn(AacTranscoder.prototype, "renderAndEncodeChunked").mockResolvedValue();
	return { prepare, encode };
}

function fakeAudioBuffer(channels: Float32Array[]): AudioBuffer {
	return {
		numberOfChannels: channels.length,
		getChannelData: (channel: number) => channels[channel],
	} as AudioBuffer;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("audio export offline render preparation", () => {
	it("routes a muted full-track clip through offline audio rendering", async () => {
		const { prepare, encode } = stubOfflineRender();
		const clips = [
			{ id: "clip", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 1, muted: true },
		];
		const muxer = {} as never;
		await muxExportAudio(new AudioExportJob(), null, muxer, "recording.mp4", {
			trimRegions: [],
			speedRegions: [],
			audioRegions: [],
			sourceAudioFallbackPaths: [],
			clipRegions: clips,
		});
		expect(prepare).toHaveBeenCalledWith("recording.mp4", {
			trimRegions: [],
			speedRegions: [],
			audioRegions: [],
			sourceAudioFallbackPaths: [],
			sourceAudioFallbackStartDelayMsByPath: undefined,
			sourceAudioTrackSettings: undefined,
			clipRegions: clips,
		});
		expect(encode).toHaveBeenCalledWith(expect.any(OfflineAudioMixer), {}, muxer);
	});

	it("rejects a cancelled chunked render instead of returning a partial WAV", async () => {
		const job = new AudioExportJob();
		vi.spyOn(OfflineAudioMixer.prototype, "prepareOfflineRender").mockResolvedValue({
			mainBufferEntry: null,
			companionEntries: [],
			outputDurationMs: 1000,
			numChannels: 2,
		} as never);
		vi.spyOn(OfflineAudioMixer.prototype, "renderChunked").mockImplementation(async () =>
			job.cancel(),
		);
		await expect(renderEditedAudioTrack(job, "source.mp4")).rejects.toThrow("Export cancelled");
	});

	it("keeps embedded source audio separate from external companion sidecars", async () => {
		const mainBuffer = { duration: 10, numberOfChannels: 2 } as AudioBuffer;
		const micBuffer = { duration: 9.5, numberOfChannels: 1 } as AudioBuffer;

		const decodeAudioFromUrl = vi
			.spyOn(AudioDecodeSource.prototype, "decodeAudioFromUrl")
			.mockImplementation(async (url: string) => {
				if (url === "file:///tmp/recording.mp4") {
					return mainBuffer;
				}
				if (url === "/tmp/recording.mic.wav") {
					return micBuffer;
				}
				return null;
			});
		vi.spyOn(AudioDecodeSource.prototype, "getMediaDurationSec").mockResolvedValue(10);

		const prepared = await createMixer().prepareOfflineRender(
			"file:///tmp/recording.mp4",
			sources(["/tmp/recording.mp4", "/tmp/recording.mic.wav"]),
		);

		expect(prepared.mainBufferEntry?.buffer).toBe(mainBuffer);
		expect(prepared.mainBufferEntry?.gain).toBe(1);
		expect(prepared.companionEntries).toHaveLength(1);
		expect(prepared.companionEntries[0]?.buffer).toBe(micBuffer);
		expect(prepared.companionEntries[0]?.gain).toBe(1);
		expect(decodeAudioFromUrl).toHaveBeenCalledWith("file:///tmp/recording.mp4");
		expect(decodeAudioFromUrl).toHaveBeenCalledWith("/tmp/recording.mic.wav");
		expect(decodeAudioFromUrl).not.toHaveBeenCalledWith("/tmp/recording.mp4");
	});

	it.each([
		["the same", "file:///tmp/recording.mp4"],
		["a differently spelled", "file:///TMP/recording.mp4"],
	])("exports a mic-only recording's cleaned copy instead of its own track (%s video path)", async (_case, videoUrl) => {
		const cleanBuffer = { duration: 10, numberOfChannels: 2 } as AudioBuffer;
		const clean = "/data/voice-cleanup/4567cdef.recording.m4a";
		const decodeAudioFromUrl = vi
			.spyOn(AudioDecodeSource.prototype, "decodeAudioFromUrl")
			.mockImplementation(async (url: string) => (url === clean ? cleanBuffer : null));
		vi.spyOn(AudioDecodeSource.prototype, "getMediaDurationSec").mockResolvedValue(10);
		vi.spyOn(AacTranscoder.prototype, "renderAndEncodeChunked").mockResolvedValue();
		vi.spyOn(AudioDecodeSource.prototype, "loadAudioFileDemuxer").mockResolvedValue(null);

		// "Clean up voice" lists the cleaned copy followed by the video.
		const paths = [clean, "/tmp/recording.mp4"];
		await muxExportAudio(new AudioExportJob(), null, {} as never, videoUrl, {
			trimRegions: [],
			speedRegions: [],
			audioRegions: [],
			sourceAudioFallbackPaths: paths,
		});
		decodeAudioFromUrl.mockClear();

		const prepared = await createMixer().prepareOfflineRender(videoUrl, sources(paths));
		expect(prepared.mainBufferEntry).toBeNull();
		expect(prepared.companionEntries.map((entry) => entry.buffer)).toEqual([cleanBuffer]);
		expect(decodeAudioFromUrl).toHaveBeenCalledTimes(1);
		expect(decodeAudioFromUrl).toHaveBeenCalledWith(clean);
	});

	it("does not treat a single embedded fallback path as an external sidecar", async () => {
		const loadAudioFileDemuxer = vi.spyOn(AudioDecodeSource.prototype, "loadAudioFileDemuxer");
		const { prepare } = stubOfflineRender();

		await muxExportAudio(new AudioExportJob(), null, {} as never, "file:///tmp/recording.mp4", {
			trimRegions: [],
			speedRegions: [],
			audioRegions: [],
			sourceAudioFallbackPaths: ["/tmp/recording.mp4"],
		});

		expect(loadAudioFileDemuxer).not.toHaveBeenCalled();
		expect(prepare).not.toHaveBeenCalled();
	});

	it("uses recorded companion start-delay metadata instead of inferring from duration gap", async () => {
		const mainBuffer = { duration: 600, numberOfChannels: 2 } as AudioBuffer;
		const micBuffer = { duration: 565, numberOfChannels: 1 } as AudioBuffer;

		vi.spyOn(AudioDecodeSource.prototype, "decodeAudioFromUrl").mockImplementation(
			async (url: string) => {
				if (url === "file:///tmp/recording.mp4") {
					return mainBuffer;
				}
				if (url === "/tmp/recording.mic.webm") {
					return micBuffer;
				}
				return null;
			},
		);

		const prepared = await createMixer().prepareOfflineRender(
			"file:///tmp/recording.mp4",
			sources(["/tmp/recording.mic.webm"], { "/tmp/recording.mic.webm": 3_500 }),
		);

		expect(prepared.companionEntries[0]?.startDelaySec).toBeCloseTo(3.5);
	});

	it("avoids the single-sidecar fast path when companion timing metadata is present", async () => {
		const loadAudioFileDemuxer = vi.spyOn(AudioDecodeSource.prototype, "loadAudioFileDemuxer");
		const { prepare } = stubOfflineRender();

		await muxExportAudio(new AudioExportJob(), null, {} as never, "file:///tmp/recording.mp4", {
			trimRegions: [],
			speedRegions: [],
			audioRegions: [],
			sourceAudioFallbackPaths: ["/tmp/recording.mic.webm"],
			sourceAudioFallbackStartDelayMsByPath: { "/tmp/recording.mic.webm": 2_000 },
		});

		expect(loadAudioFileDemuxer).not.toHaveBeenCalled();
		expect(prepare).toHaveBeenCalled();
	});

	it("avoids the single-sidecar fast path for legacy mac mic sidecars that still need embedded audio", async () => {
		const loadAudioFileDemuxer = vi.spyOn(AudioDecodeSource.prototype, "loadAudioFileDemuxer");
		const { prepare } = stubOfflineRender();

		await muxExportAudio(
			new AudioExportJob(),
			{} as never,
			{} as never,
			"file:///tmp/recording.mp4",
			{
				trimRegions: [],
				speedRegions: [],
				audioRegions: [],
				sourceAudioFallbackPaths: ["/tmp/recording.mic.m4a"],
			},
		);

		expect(loadAudioFileDemuxer).not.toHaveBeenCalled();
		expect(prepare).toHaveBeenCalled();
	});

	it("soft-limits mixed peaks before encoding or WAV conversion", () => {
		const samples = new Float32Array([
			-1.6,
			-0.5,
			Number.NEGATIVE_INFINITY,
			Number.NaN,
			0,
			0.5,
			0.95,
			Number.POSITIVE_INFINITY,
			1.6,
		]);
		const changed = softLimitOfflineMixPeaksInPlace(fakeAudioBuffer([samples]));

		expect(changed).toBe(true);
		expect(samples[0]).toBeGreaterThanOrEqual(-0.986);
		expect(samples[1]).toBe(-0.5);
		expect(samples[2]).toBe(0);
		expect(samples[3]).toBe(0);
		expect(samples[5]).toBe(0.5);
		expect(samples[6]).toBeLessThan(0.95);
		expect(samples[6]).toBeGreaterThan(0.9);
		expect(samples[7]).toBe(0);
		expect(samples[8]).toBeLessThanOrEqual(0.986);
	});

	it("runs the offline mix limiter for every rendered chunk", async () => {
		const renderedSamples = new Float32Array([1.4]);
		const renderedBuffer = fakeAudioBuffer([renderedSamples]);
		const originalOfflineAudioContext = globalThis.OfflineAudioContext;
		(
			globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext }
		).OfflineAudioContext = class {
			constructor() {}

			startRendering() {
				return Promise.resolve(renderedBuffer);
			}
		} as unknown as typeof OfflineAudioContext;

		try {
			let observedPeak = Number.POSITIVE_INFINITY;
			await createMixer().renderChunked(
				{
					mainBufferEntry: null,
					companionEntries: [],
					regionEntries: [],
					mutedSourceOutputRangesSec: [],
					slices: [],
					outputDurationMs: 100,
					numChannels: 1,
				},
				0.1,
				async (rendered) => {
					observedPeak = rendered.getChannelData(0)[0] ?? 0;
				},
			);

			expect(observedPeak).toBeLessThanOrEqual(0.986);
		} finally {
			(
				globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext }
			).OfflineAudioContext = originalOfflineAudioContext;
		}
	});

	it("computes measured loudness makeup gain above 1.0 for quiet normalized sources and regions", async () => {
		const quietSamples = new Float32Array(48_000);
		const quietPeak = 10 ** (-32 / 20) * Math.SQRT2;
		for (let i = 0; i < quietSamples.length; i += 1) {
			quietSamples[i] = quietPeak * Math.sin((2 * Math.PI * 440 * i) / 48_000);
		}
		const quietBuffer = {
			sampleRate: 48_000,
			duration: 1,
			length: quietSamples.length,
			numberOfChannels: 1,
			getChannelData: () => quietSamples,
		} as unknown as AudioBuffer;

		vi.spyOn(AudioDecodeSource.prototype, "decodeAudioFromUrl").mockResolvedValue(quietBuffer);
		vi.spyOn(AudioDecodeSource.prototype, "getMediaDurationSec").mockResolvedValue(1);

		const prepared = await createMixer().prepareOfflineRender("file:///tmp/recording.mp4", {
			trimRegions: [],
			speedRegions: [],
			audioRegions: [
				{
					id: "r1",
					startMs: 0,
					endMs: 1000,
					audioPath: "/tmp/music.wav",
					volume: 1,
					normalize: true,
					fadeInMs: 250,
					fadeOutMs: 250,
				},
			],
			sourceAudioFallbackPaths: [],
			sourceAudioTrackSettings: {
				mixed: { volume: 1, normalize: true },
			},
		});

		expect(prepared.hasNormalizedAudio).toBe(true);
		expect(prepared.mainBufferEntry?.gain).toBeGreaterThan(5);
		expect(prepared.regionEntries[0]?.gain).toBeGreaterThan(5);
	});
});
