import { describe, expect, it, vi } from "vitest";

// diagnostics.ts (the chunk timing summary) resolves app paths at import time.
vi.mock("electron", () => ({ app: { getPath: () => "/tmp/framelo-test" } }));

import { buildMicrophoneSidecarMetadata } from "./microphoneSidecarMetadata";

// The renderer sends these fields over IPC; only well-formed values may reach the sidecar JSON.
describe("buildMicrophoneSidecarMetadata", () => {
	it("keeps nothing when the renderer sent nothing usable", () => {
		expect(buildMicrophoneSidecarMetadata()).toEqual({});
		expect(
			buildMicrophoneSidecarMetadata({
				startDelayMs: -5,
				browserMicrophoneProfile: 3 as unknown as string,
				requestedConstraints: ["not", "a", "record"],
				mediaTrackSettings: { nested: { a: 1 } } as unknown as Record<string, string>,
				audioInputDevices: "mic",
				mediaRecorder: null,
				chunkEvents: {},
				pauseIntervals: [null, { startElapsedMs: -1 }],
			}),
		).toEqual({});
	});

	it("keeps the request fields that are well formed, rounding the start delay", () => {
		expect(
			buildMicrophoneSidecarMetadata({
				startDelayMs: 12.6,
				browserMicrophoneProfile: "voice",
				requestedBrowserMicrophoneProfile: "raw",
				requestedConstraints: { echoCancellation: false },
				mediaTrackSettings: {
					sampleRate: 48_000,
					deviceId: "abc",
					autoGainControl: true,
					x: null,
				} as never,
			}),
		).toEqual({
			startDelayMs: 13,
			browserMicrophoneProfile: "voice",
			requestedBrowserMicrophoneProfile: "raw",
			requestedConstraints: { echoCancellation: false },
			mediaTrackSettings: { sampleRate: 48_000, deviceId: "abc", autoGainControl: true },
		});
	});

	it("drops devices without an id and defaults a missing label", () => {
		const { audioInputDevices } = buildMicrophoneSidecarMetadata({
			audioInputDevices: [
				{ deviceId: "a", groupId: "g", label: "USB mic" },
				{ deviceId: "b", groupId: 7 },
				{ label: "no id" },
				"junk",
			],
		});
		expect(audioInputDevices).toEqual([
			{ deviceId: "a", groupId: "g", label: "USB mic" },
			{ deviceId: "b", label: "" },
		]);
	});

	it("keeps only the typed media recorder fields and omits an empty recorder", () => {
		expect(
			buildMicrophoneSidecarMetadata({
				mediaRecorder: {
					mimeType: "audio/webm",
					audioBitsPerSecond: 127_999.6,
					timesliceMs: "250",
				},
			}).mediaRecorder,
		).toEqual({ mimeType: "audio/webm", audioBitsPerSecond: 128_000 });
		expect(buildMicrophoneSidecarMetadata({ mediaRecorder: { mimeType: 1 } })).toEqual({});
	});

	it("rejects chunk events with missing, negative or non-finite required fields", () => {
		const { chunkEvents } = buildMicrophoneSidecarMetadata({
			chunkEvents: [
				{
					index: 0.4,
					size: 99.5,
					elapsedMs: 250.2,
					deltaMs: -3,
					recordedElapsedMs: 240.7,
					recordedDeltaMs: "x",
				},
				{ index: -1, size: 1, elapsedMs: 1 },
				{ index: 1, size: Number.NaN, elapsedMs: 1 },
				{ index: 2, size: 1, elapsedMs: Number.POSITIVE_INFINITY },
				{ index: 3, size: 1 },
				{ index: 4, size: 10, elapsedMs: 500, recordedElapsedMs: -1, deltaMs: 250 },
			],
		});
		expect(chunkEvents).toEqual([
			{
				index: 0,
				size: 100,
				elapsedMs: 250,
				deltaMs: 0,
				recordedElapsedMs: 241,
				recordedDeltaMs: null,
			},
			{ index: 4, size: 10, elapsedMs: 500, deltaMs: 250, recordedDeltaMs: null },
		]);
	});

	it("keeps a pause end only when it is not before the start", () => {
		const { pauseIntervals } = buildMicrophoneSidecarMetadata({
			pauseIntervals: [
				{ startElapsedMs: 1000.4, endElapsedMs: 1500.6, durationMs: 500.2 },
				{ startElapsedMs: 2000, endElapsedMs: 1999, durationMs: -1 },
				{ endElapsedMs: 10 },
			],
		});
		expect(pauseIntervals).toEqual([
			{ startElapsedMs: 1000, endElapsedMs: 1501, durationMs: 500 },
			{ startElapsedMs: 2000 },
		]);
	});

	it("summarizes chunk timing from the valid events, using the recorder timeslice", () => {
		const metadata = buildMicrophoneSidecarMetadata({
			mediaRecorder: { timesliceMs: 100 },
			chunkEvents: [
				{ index: 0, size: 1, elapsedMs: 100, deltaMs: 100 },
				{ index: 1, size: 1, elapsedMs: 900, deltaMs: 800 },
			],
		});
		expect(metadata.chunkTiming).toMatchObject({
			timesliceMs: 100,
			wallClockGaps: [{ index: 1, deltaMs: 800, elapsedMs: 900 }],
		});
		expect(buildMicrophoneSidecarMetadata({ chunkEvents: [{ index: 1 }] })).not.toHaveProperty(
			"chunkTiming",
		);
	});
});
