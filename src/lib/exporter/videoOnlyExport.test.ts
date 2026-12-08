import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { testRenderTimeline } from "@/lib/scene/testing/renderTimeline";
import type { DecodedVideoInfo } from "./streamingDecoder";
import { buildNativeAudioPlan } from "./videoExporter/nativeAudioPlan";

// GIF exports render a silent MP4 (`videoOnly`): no exporter may plan, render or mux audio,
// even when the project has speed edits and companion audio that would normally need it.

const videoInfo: DecodedVideoInfo = {
	width: 1920,
	height: 1080,
	duration: 60,
	streamDuration: 60,
	frameRate: 30,
	codec: "h264",
	hasAudio: true,
	audioCodec: "aac",
	audioSampleRate: 48_000,
};

const speedRegions: SpeedRegion[] = [{ id: "speed-1", startMs: 1_000, endMs: 4_000, speed: 2 }];

function config(overrides: Record<string, unknown> = {}) {
	return {
		videoUrl: "file:///recording.mp4",
		width: 1280,
		height: 720,
		frameRate: 30,
		bitrate: 8_000_000,
		wallpaper: "#101010",
		padding: 0,
		borderRadius: 0,
		backgroundBlur: 0,
		shadowIntensity: 0,
		showShadow: false,
		cropRegion: { x: 0, y: 0, width: 1, height: 1 },
		timeline: testRenderTimeline({ speedRegions }),
		sourceAudioFallbackPaths: ["/recordings/recording.mic.wav"],
		...overrides,
	} as never;
}

describe("videoOnly exports", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("plans no audio", () => {
		vi.stubGlobal("window", { electronAPI: {} });
		expect(buildNativeAudioPlan(config(), videoInfo).audioMode).not.toBe("none");

		const plan = buildNativeAudioPlan(config({ videoOnly: true }), videoInfo);
		expect(plan).toEqual({ audioMode: "none" });
	});
});
