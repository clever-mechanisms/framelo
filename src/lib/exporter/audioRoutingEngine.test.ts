import { describe, expect, it } from "vitest";
import { buildResolvedAudioPlan, getSourceTrackIdFromPath } from "./audioRoutingEngine";

describe("getSourceTrackIdFromPath", () => {
	it.each([
		["/recordings/recording-mic.wav", "mic"],
		["/recordings/recording-system.wav", "system"],
		["/recordings/system.mp4", "system"],
		["/recordings/mic.wav", "mic"],
		["mic.wav", "mic"],
		["system.m4a", "system"],
		["/recordings/recording_mic.wav", "mic"],
		["/Recordings/recording.SYSTEM.m4a", "system"],
		["/recordings/recording_mic_take.wav", "mic"],
	])("classifies companion path %s as %s", (path, trackId) => {
		expect(getSourceTrackIdFromPath(path)).toBe(trackId);
	});

	it.each([
		"atomic.wav",
		"dynamic.mp4",
		"ecosystem.m4a",
	])("keeps ordinary filename %s on the mixed track", (filename) => {
		expect(getSourceTrackIdFromPath(`/recordings/${filename}`)).toBe("mixed");
	});

	it("does not suppress the mixed track when another filename ends with mic.wav", () => {
		const plan = buildResolvedAudioPlan({
			videoResource: "/recordings/recording.mp4",
			sourceAudioFallbackPaths: ["/recordings/mix.wav", "/recordings/atomic.wav"],
		});

		expect(plan.pathsByTrack).toEqual({ mixed: "/recordings/mix.wav" });
		expect(plan.playbackPaths).toEqual(["/recordings/mix.wav"]);
	});

	it("routes mic and system companions onto their dedicated playback tracks", () => {
		const plan = buildResolvedAudioPlan({
			videoResource: "/recordings/recording.mp4",
			sourceAudioFallbackPaths: [
				"/recordings/recording.mp4",
				"/recordings/recording-mic.wav",
				"/recordings/system.mp4",
			],
		});

		expect(plan.pathsByTrack).toEqual({
			mic: "/recordings/recording-mic.wav",
			system: "/recordings/system.mp4",
		});
		expect(plan.playbackPaths).toEqual([
			"/recordings/system.mp4",
			"/recordings/recording-mic.wav",
		]);
	});

	it("does not clamp normalized AudioRegion gain at 1.0 when volume is 100%", () => {
		const plan = buildResolvedAudioPlan({
			videoResource: "/recordings/recording.mp4",
			sourceAudioFallbackPaths: ["/recordings/recording.mp4"],
			audioRegions: [
				{
					id: "music-1",
					startMs: 1000,
					endMs: 6000,
					audioPath: "/audio/quiet-voiceover.wav",
					volume: 1,
					normalize: true,
					fadeInMs: 500,
					fadeOutMs: 1200,
				},
				{
					id: "music-2",
					startMs: 7000,
					endMs: 10000,
					audioPath: "/audio/bg.wav",
					volume: 1,
					normalize: false,
				},
			],
			regionNormalizeGainById: {
				"music-1": 3.5,
				"music-2": 3.5,
			},
			sourceTrackGainById: {
				mixed: 4.2,
			},
		});

		const normalizedTrack = plan.tracks.find((track) => track.id === "user:music-1");
		const unnormalizedTrack = plan.tracks.find((track) => track.id === "user:music-2");
		const embeddedTrack = plan.tracks.find((track) => track.kind === "embedded");

		expect(normalizedTrack?.gain).toBe(3.5);
		expect(normalizedTrack?.fadeInMs).toBe(500);
		expect(normalizedTrack?.fadeOutMs).toBe(1200);
		expect(unnormalizedTrack?.gain).toBe(1);
		expect(embeddedTrack?.gain).toBe(4.2);
	});
});
