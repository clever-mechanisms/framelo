import { describe, expect, it, vi } from "vitest";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { OfflineAudioSources } from "../audioProcessorShared";
import type { AudioDecodeSource } from "./audioDecodeSource";
import { AudioExportJob } from "./audioExportJob";
import { OfflineAudioMixer } from "./offlineMixer";
import { scheduleBufferThroughTimeline, scheduleRegionForChunk } from "./timelineScheduler";

const { buffer } = vi.hoisted(() => ({
	buffer: { duration: 12, numberOfChannels: 2 } as AudioBuffer,
}));
vi.mock("./wsolaStretch", () => ({ stretchAudioBuffer: () => buffer }));

function clipSources(clipRegions: ClipRegion[]): OfflineAudioSources {
	return {
		trimRegions: [],
		speedRegions: [],
		audioRegions: [],
		sourceAudioFallbackPaths: [],
		clipRegions,
	};
}

/** A mixer whose sources all decode to `buffer` (12 s). */
function createMixer() {
	const source = {
		decodeAudioFromUrl: async () => buffer,
		getMediaDurationSec: async () => 12,
	} as unknown as AudioDecodeSource;
	return new OfflineAudioMixer(new AudioExportJob(), source);
}
const clips = [
	{ id: "a", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 3 },
	{ id: "b", startMs: 2000, endMs: 4000, sourceStartMs: 6000, speed: 3 },
];
function context() {
	const starts: ReturnType<typeof vi.fn>[] = [];
	return {
		starts,
		ctx: {
			destination: {},
			createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
			createBufferSource: () => {
				const start = vi.fn();
				starts.push(start);
				return { playbackRate: { value: 1 }, connect: vi.fn(), start };
			},
		} as unknown as OfflineAudioContext,
	};
}

describe("clip audio timeline", () => {
	it("keeps the silent middle interval and schedules retained source at its timeline position", async () => {
		const prepared = await createMixer().prepareOfflineRender(
			"file:///tmp/source.mp4",
			clipSources(clips),
		);
		expect(prepared.outputDurationMs).toBe(4000);
		expect(prepared.slices).toEqual([
			{ sourceStartMs: 0, sourceEndMs: 3000, speed: 3, outputStartMs: 0 },
			{ sourceStartMs: 6000, sourceEndMs: 12000, speed: 3, outputStartMs: 2000 },
		]);
		const { starts, ctx } = context();
		scheduleBufferThroughTimeline(ctx, { buffer }, prepared.slices);
		expect(starts.map((start) => start.mock.calls[0][0])).toEqual([0, 2]);
	});
	it("keeps independently placed music at 1x across the video gap", () => {
		const { starts, ctx } = context();
		scheduleRegionForChunk(
			ctx,
			buffer,
			{ startMs: 500, endMs: 3500, volume: 1 } as AudioRegion,
			[],
			0,
			4,
			true,
		);
		expect(starts[0]).toHaveBeenCalledWith(0.5, 0, 3);
	});
	it("schedules a clip correctly when its audio straddles an offline chunk boundary", async () => {
		const prepared = await createMixer().prepareOfflineRender(
			"file:///tmp/source.mp4",
			clipSources(clips),
		);
		const { starts, ctx } = context();
		scheduleBufferThroughTimeline(ctx, { buffer, gain: 1 }, prepared.slices, 2.5, 1);
		expect(starts).toHaveLength(1);
		expect(starts[0]).toHaveBeenCalledWith(0);
	});
	it("an explicitly empty clip list schedules no source audio", async () => {
		const prepared = await createMixer().prepareOfflineRender(
			"file:///tmp/source.mp4",
			clipSources([]),
		);
		expect(prepared.slices).toEqual([]);
		expect(prepared.outputDurationMs).toBe(12000);
	});

	it("schedules fade-in and fade-out gain ramps cleanly across chunk boundaries and boosted normalized gain", () => {
		const events: Array<{ op: string; value: number; time: number }> = [];
		const ctx = {
			destination: {},
			createGain: () => ({
				gain: {
					value: 1,
					setValueAtTime: (value: number, time: number) =>
						events.push({ op: "set", value, time }),
					linearRampToValueAtTime: (value: number, time: number) =>
						events.push({ op: "ramp", value, time }),
				},
				connect: vi.fn(),
			}),
			createBufferSource: () => ({
				playbackRate: { value: 1 },
				connect: vi.fn(),
				start: vi.fn(),
			}),
		} as unknown as OfflineAudioContext;

		const region: AudioRegion = {
			id: "r1",
			startMs: 1000,
			endMs: 5000,
			audioPath: "/music.wav",
			volume: 1,
			normalize: true,
			fadeInMs: 1000,
			fadeOutMs: 1000,
		};

		// Whole region in chunk [0, 10] with normalized gain 2.5 (above 1.0)
		scheduleRegionForChunk(ctx, buffer, region, [], 0, 10, true, 2.5);
		expect(events).toEqual([
			{ op: "set", value: 0, time: 1 },
			{ op: "ramp", value: 2.5, time: 2 },
			{ op: "ramp", value: 2.5, time: 4 },
			{ op: "ramp", value: 0, time: 5 },
		]);

		// Chunk boundary cutting right through the fade-in at t = 1.5s
		events.length = 0;
		scheduleRegionForChunk(ctx, buffer, region, [], 1.5, 4, true, 2.5);
		expect(events).toEqual([
			{ op: "set", value: 1.25, time: 0 },
			{ op: "ramp", value: 2.5, time: 0.5 },
			{ op: "ramp", value: 2.5, time: 2.5 },
			{ op: "ramp", value: 0, time: 3.5 },
		]);

		// Overlapping fades (3s + 3s on 4s region -> 2s + 2s peak at midpoint)
		events.length = 0;
		scheduleRegionForChunk(
			ctx,
			buffer,
			{ ...region, fadeInMs: 3000, fadeOutMs: 3000 },
			[],
			0,
			10,
			true,
			2,
		);
		expect(events).toEqual([
			{ op: "set", value: 0, time: 1 },
			{ op: "ramp", value: 2, time: 3 },
			{ op: "ramp", value: 0, time: 5 },
		]);
	});
});
