import { describe, expect, it } from "vitest";
import { getCaptionCompanionAudioCandidates } from "./audioCandidates";

describe("getCaptionCompanionAudioCandidates", () => {
	it("prefers microphone audio and includes system audio when both sidecars exist", () => {
		expect(
			getCaptionCompanionAudioCandidates([
				{
					layout: "native-m4a",
					micPath: "recording.mic.m4a",
					systemPath: "recording.system.m4a",
					usablePaths: ["recording.system.m4a", "recording.mic.m4a"],
				},
			]),
		).toEqual([
			{ path: "recording.mic.m4a", label: "microphone audio sidecar" },
			{ path: "recording.system.m4a", label: "system audio sidecar" },
		]);
	});

	it("omits companion paths that were not found on disk", () => {
		expect(
			getCaptionCompanionAudioCandidates([
				{
					layout: "native-m4a",
					micPath: "recording.mic.m4a",
					systemPath: "recording.system.m4a",
					usablePaths: ["recording.mic.m4a"],
				},
			]),
		).toEqual([{ path: "recording.mic.m4a", label: "microphone audio sidecar" }]);
	});
});
