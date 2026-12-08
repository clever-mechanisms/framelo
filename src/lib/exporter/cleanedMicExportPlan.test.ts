import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { testRenderTimeline } from "@/lib/scene/testing/renderTimeline";
import type { DecodedVideoInfo } from "./streamingDecoder";
import { buildNativeAudioPlan } from "./videoExporter/nativeAudioPlan";

// "Clean up voice" on a native mic-only recording lists the cleaned copy of its own track
// followed by the video. The exporter's native-mux audio plan must render that list through
// the routing (which drops the video's track), never copy or trim the video's raw audio.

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

const CLEAN = "/data/voice-cleanup/4567cdef.recording.m4a";

type AudioPlanProbe = {
	audioMode: string;
	strategy?: string;
	audioSourcePath?: string;
	sourceAudioFallbackPaths?: string[];
};

function config(overrides: Record<string, unknown> = {}) {
	return {
		videoUrl: "file:///recordings/recording.mp4",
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
		sourceAudioFallbackPaths: [CLEAN, "/recordings/recording.mp4"],
		timeline: testRenderTimeline(),
		...overrides,
	} as never;
}

const speedRegions: SpeedRegion[] = [{ id: "speed-1", startMs: 1_000, endMs: 4_000, speed: 2 }];

describe("exporter with a cleaned mic-only recording", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each([
		["no edits", {}],
		["speed edits", { timeline: testRenderTimeline({ speedRegions }) }],
		[
			"trims",
			{
				timeline: testRenderTimeline({
					trimRegions: [{ id: "trim-1", startMs: 1_000, endMs: 2_000 }],
				}),
			},
		],
		// The media URL main resolved can spell the folder differently from the editor's path.
		["a differently spelled video", { videoUrl: "file:///Recordings/recording.mp4" }],
	])("renders the cleaned copy with %s", (_edits, overrides) => {
		vi.stubGlobal("window", { electronAPI: {} });
		const plan = buildNativeAudioPlan(config(overrides), videoInfo) as AudioPlanProbe;
		expect(plan.audioMode).toBe("edited-track");
		expect(plan.strategy).toBe("offline-render-fallback");
		expect(plan.audioSourcePath).toBeUndefined();
		// The offline render routes the list.
		if (plan.sourceAudioFallbackPaths) expect(plan.sourceAudioFallbackPaths).toContain(CLEAN);
	});
});
