import { describe, expect, it } from "vitest";
import type { AudioPeaksData } from "@/lib/scene/model/audioTypes";
import {
	buildSourceSidecarPathCandidates,
	buildTimelineSourceAudioTracks,
	resolveHasSourceAudio,
	resolveSourceAudioPeaksResource,
	type SourceAudioPresence,
} from "./sourceAudioTracks";

function peaks(id: number): AudioPeaksData {
	return {
		durationMs: 1000,
		peaks: new Float32Array([id]),
	};
}

const labels = {
	system: "Source System",
	mic: "Source Mic",
	mixed: "Source",
};

describe("timeline source audio tracks", () => {
	it("builds candidates for sidecar containers", () => {
		expect(
			buildSourceSidecarPathCandidates("/Users/me/Framelo/recording-1.mp4", "mic"),
		).toEqual([
			"/Users/me/Framelo/recording-1.mic.wav",
			"/Users/me/Framelo/recording-1.mic.m4a",
			"/Users/me/Framelo/recording-1.mic.webm",
		]);
	});

	it("keeps embedded system audio controllable when mic is a sidecar", () => {
		const source = peaks(1);
		const mic = peaks(2);

		expect(
			buildTimelineSourceAudioTracks({
				hasSourceAudio: true,
				sourceAudioPeaks: source,
				micSidecarPeaks: mic,
				systemSidecarPeaks: null,
				labels,
			}),
		).toEqual([
			{ id: "system", label: "Source System", peaks: source },
			{ id: "mic", label: "Source Mic", peaks: mic },
		]);
	});

	it("does not invent a system track when only the mic sidecar exists", () => {
		const mic = peaks(2);

		expect(
			buildTimelineSourceAudioTracks({
				hasSourceAudio: false,
				sourceAudioPeaks: null,
				micSidecarPeaks: mic,
				systemSidecarPeaks: null,
				labels,
			}),
		).toEqual([{ id: "mic", label: "Source Mic", peaks: mic }]);
	});

	it("uses dedicated sidecars over the embedded track when both source tracks exist", () => {
		const source = peaks(1);
		const system = peaks(2);
		const mic = peaks(3);

		expect(
			buildTimelineSourceAudioTracks({
				hasSourceAudio: true,
				sourceAudioPeaks: source,
				micSidecarPeaks: mic,
				systemSidecarPeaks: system,
				labels,
			}),
		).toEqual([
			{ id: "system", label: "Source System", peaks: system },
			{ id: "mic", label: "Source Mic", peaks: mic },
		]);
	});

	it("falls back to one mixed source track when no dedicated sidecar exists", () => {
		const source = peaks(1);

		expect(
			buildTimelineSourceAudioTracks({
				hasSourceAudio: true,
				sourceAudioPeaks: source,
				micSidecarPeaks: null,
				systemSidecarPeaks: null,
				labels,
			}),
		).toEqual([{ id: "mixed", label: "Source", peaks: source }]);
	});

	it("lists the source track before its peaks load", () => {
		expect(
			buildTimelineSourceAudioTracks({
				hasSourceAudio: true,
				sourceAudioPeaks: null,
				micSidecarPeaks: null,
				systemSidecarPeaks: null,
				labels,
			}),
		).toEqual([{ id: "mixed", label: "Source", peaks: null }]);

		const mic = peaks(2);
		expect(
			buildTimelineSourceAudioTracks({
				hasSourceAudio: true,
				sourceAudioPeaks: null,
				micSidecarPeaks: mic,
				systemSidecarPeaks: null,
				labels,
			}),
		).toEqual([
			{ id: "system", label: "Source System", peaks: null },
			{ id: "mic", label: "Source Mic", peaks: mic },
		]);
	});

	it("decodes the source video only when no system sidecar replaces it", () => {
		const videoPath = "/recordings/a.mp4";
		const base = {
			videoPath,
			sourceAudioPresence: "present" as const,
			sourceAudioVisible: true,
		};
		expect(
			resolveSourceAudioPeaksResource({
				...base,
				sidecarPeaksSettled: false,
				hasSystemSidecarPeaks: false,
			}),
		).toBeNull();
		expect(
			resolveSourceAudioPeaksResource({
				...base,
				sidecarPeaksSettled: true,
				hasSystemSidecarPeaks: true,
			}),
		).toBeNull();
		expect(
			resolveSourceAudioPeaksResource({
				...base,
				sidecarPeaksSettled: true,
				hasSystemSidecarPeaks: false,
			}),
		).toBe(videoPath);
	});

	it("decodes the source video only while its audio rows are visible", () => {
		const videoPath = "/recordings/a.mp4";
		const base = { videoPath, sidecarPeaksSettled: true, hasSystemSidecarPeaks: false };
		const resolve = (sourceAudioPresence: SourceAudioPresence, sourceAudioVisible: boolean) =>
			resolveSourceAudioPeaksResource({ ...base, sourceAudioPresence, sourceAudioVisible });

		expect(resolve("present", false)).toBeNull();
		expect(resolve("present", true)).toBe(videoPath);
		// Nothing to decode while probing or without an audio stream.
		expect(resolve("pending", true)).toBeNull();
		expect(resolve("absent", true)).toBeNull();
		// Without a probe the peaks decide whether the track exists, so load them.
		expect(resolve("unknown", false)).toBe(videoPath);
	});

	it("takes source track existence from the probe, not the peaks", () => {
		expect(resolveHasSourceAudio("present", null)).toBe(true);
		expect(resolveHasSourceAudio("absent", peaks(1))).toBe(false);
		expect(resolveHasSourceAudio("pending", null)).toBe(false);
		expect(resolveHasSourceAudio("unknown", null)).toBe(false);
		expect(resolveHasSourceAudio("unknown", peaks(1))).toBe(true);
	});
});
