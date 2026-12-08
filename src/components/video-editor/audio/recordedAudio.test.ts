import { describe, expect, it } from "vitest";
import {
	areRecordedTracksNormalized,
	orderRecordedAudioTracks,
	setRecordedTracksNormalize,
	setRecordedTrackVolume,
} from "./recordedAudio";

describe("recorded audio settings", () => {
	it("lists the microphone first, then system audio, then the mixed track", () => {
		const ordered = orderRecordedAudioTracks([
			{ id: "mixed", label: "Source" },
			{ id: "system", label: "Source System" },
			{ id: "mic", label: "Source Mic" },
		]);
		expect(ordered.map((track) => track.id)).toEqual(["mic", "system", "mixed"]);
	});

	it("sets one track's volume, clamped, and keeps its loudness setting", () => {
		const settings = { mic: { volume: 1, normalize: true } };
		expect(setRecordedTrackVolume(settings, "mic", 0.4)).toEqual({
			mic: { volume: 0.4, normalize: true },
		});
		expect(setRecordedTrackVolume(settings, "system", 3)).toEqual({
			...settings,
			system: { volume: 1, normalize: false },
		});
		expect(setRecordedTrackVolume(settings, "mic", Number.NaN)).toBe(settings);
		expect(setRecordedTrackVolume(settings, "mic", 1)).toBe(settings);
	});

	it("evens out every recorded track at once", () => {
		const settings = { mic: { volume: 0.5, normalize: false } };
		const next = setRecordedTracksNormalize(settings, ["mic", "system"], true);
		expect(next).toEqual({
			mic: { volume: 0.5, normalize: true },
			system: { volume: 1, normalize: true },
		});
		expect(areRecordedTracksNormalized(next, ["mic", "system"])).toBe(true);
		expect(areRecordedTracksNormalized(settings, ["mic"])).toBe(false);
		expect(areRecordedTracksNormalized(next, [])).toBe(false);
	});
});
