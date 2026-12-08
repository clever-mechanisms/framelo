import { describe, expect, it } from "vitest";
import {
	getNativeAudioPlanSourceCodec,
	shouldPrepareNativeSourceAudioEarly,
} from "./nativeAudioPlan";

describe("background native audio preparation", () => {
	it("flags plans whose finalize mux may filter or re-encode source audio", () => {
		expect(
			shouldPrepareNativeSourceAudioEarly({
				audioMode: "trim-source",
				audioSourcePath: "/rec.mp4",
				trimSegments: [{ startMs: 0, endMs: 1000 }],
			}),
		).toBe(true);
		expect(
			shouldPrepareNativeSourceAudioEarly({
				audioMode: "copy-source",
				audioSourcePath: "/rec.mp4",
			}),
		).toBe(true);
		expect(
			shouldPrepareNativeSourceAudioEarly({
				audioMode: "edited-track",
				strategy: "filtergraph-fast-path",
				audioSourcePath: "/rec.mp4",
				audioSourceSampleRate: 48000,
				editedTrackSegments: [{ startMs: 0, endMs: 1000, speed: 1.5 }],
			}),
		).toBe(true);
		expect(
			shouldPrepareNativeSourceAudioEarly({
				audioMode: "edited-track",
				strategy: "offline-render-fallback",
			}),
		).toBe(false);
		expect(shouldPrepareNativeSourceAudioEarly({ audioMode: "none" })).toBe(false);
	});
});

describe("native audio mux codec forwarding", () => {
	it("forwards the source codec only for plans that read the source track directly", () => {
		expect(
			getNativeAudioPlanSourceCodec({
				audioMode: "copy-source",
				audioSourcePath: "/rec.mp4",
				audioSourceCodec: "mp4a.40.2",
			}),
		).toBe("mp4a.40.2");
		expect(
			getNativeAudioPlanSourceCodec({
				audioMode: "copy-source",
				audioSourcePath: "/rec.mic.m4a",
			}),
		).toBeNull();
		expect(
			getNativeAudioPlanSourceCodec({
				audioMode: "edited-track",
				strategy: "offline-render-fallback",
			}),
		).toBeNull();
		expect(getNativeAudioPlanSourceCodec({ audioMode: "none" })).toBeNull();
	});
});
