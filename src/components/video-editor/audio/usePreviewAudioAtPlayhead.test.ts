import { describe, expect, it } from "vitest";
import { AUDIO_NORMALIZE_MAX_GAIN } from "@/lib/scene/model/audioTypes";
import { getSourceTrackPreviewGain } from "./usePreviewAudioAtPlayhead";

describe("getSourceTrackPreviewGain", () => {
	it("defaults to unity gain for tracks without settings", () => {
		expect(getSourceTrackPreviewGain({}, "mixed")).toBe(1);
	});

	it("applies volume and measured loudness makeup gain without clamping normalized boost to 1.0", () => {
		expect(
			getSourceTrackPreviewGain({ mixed: { volume: 0.5, normalize: false } }, "mixed", 3.5),
		).toBe(0.5);
		expect(
			getSourceTrackPreviewGain({ mixed: { volume: 0.5, normalize: true } }, "mixed", 3.5),
		).toBeCloseTo(1.75);
		expect(
			getSourceTrackPreviewGain({ mixed: { volume: 1, normalize: true } }, "mixed", 4.0),
		).toBeCloseTo(4.0);
		expect(
			getSourceTrackPreviewGain({ mixed: { volume: 1, normalize: true } }, "mixed", 0.4),
		).toBeCloseTo(0.4);
		expect(
			getSourceTrackPreviewGain({ mixed: { volume: 1, normalize: true } }, "mixed", 50),
		).toBeCloseTo(AUDIO_NORMALIZE_MAX_GAIN);
		expect(getSourceTrackPreviewGain({ mixed: { volume: 2, normalize: false } }, "mixed")).toBe(
			1,
		);
	});
});
