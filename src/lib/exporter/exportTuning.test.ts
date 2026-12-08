import { describe, expect, it } from "vitest";

import {
	capWebCodecsEncodeQueueLimit,
	getExportBackpressureProfile,
	getWebCodecsEncodeQueueLimit,
	getWebCodecsKeyFrameInterval,
	NATIVE_H264_ENCODE_QUEUE_LIMIT,
	WEBCODECS_LATENCY_MODE_PREFERENCES,
} from "./exportTuning";

describe("exportTuning", () => {
	it("prefers VideoToolbox's offline mode", () => {
		expect(WEBCODECS_LATENCY_MODE_PREFERENCES).toEqual(["quality", "realtime"]);
	});

	it("keeps queue depth bounded by encoding mode", () => {
		expect(getWebCodecsEncodeQueueLimit(60, "fast")).toBe(75);
		expect(getWebCodecsEncodeQueueLimit(60, "balanced")).toBe(120);
		expect(getWebCodecsEncodeQueueLimit(60, "quality")).toBe(144);
		expect(getWebCodecsEncodeQueueLimit(240, "fast")).toBe(96);
		expect(getWebCodecsEncodeQueueLimit(12, "balanced")).toBe(72);
	});

	it("caps the WebCodecs encode backlog", () => {
		expect(capWebCodecsEncodeQueueLimit(120)).toBe(16);
		expect(capWebCodecsEncodeQueueLimit(12)).toBe(12);
	});

	it("keeps a shallow native H.264 queue", () => {
		expect(NATIVE_H264_ENCODE_QUEUE_LIMIT).toBe(8);
	});

	it("widens keyframe spacing for faster modes", () => {
		expect(getWebCodecsKeyFrameInterval(60, "fast")).toBe(240);
		expect(getWebCodecsKeyFrameInterval(60, "balanced")).toBe(180);
		expect(getWebCodecsKeyFrameInterval(60, "quality")).toBe(150);
	});

	it("uses shallower decode buffers for the native path than for WebCodecs", () => {
		const webCodecsProfile = getExportBackpressureProfile({
			encodeBackend: "webcodecs",
			width: 1280,
			height: 720,
			frameRate: 60,
			encodingMode: "balanced",
			hardwareConcurrency: 8,
		});
		const nativeProfile = getExportBackpressureProfile({
			encodeBackend: "ffmpeg",
			width: 1280,
			height: 720,
			frameRate: 60,
			encodingMode: "balanced",
			hardwareConcurrency: 8,
		});

		expect(webCodecsProfile.name).toBe("webcodecs-balanced-plus");
		expect(webCodecsProfile.maxDecodeQueue).toBe(12);
		expect(webCodecsProfile.maxPendingFrames).toBe(32);
		expect(nativeProfile.name).toBe("native-balanced-plus");
		expect(nativeProfile.maxDecodeQueue).toBe(14);
		expect(nativeProfile.maxPendingFrames).toBe(40);
		expect(nativeProfile.maxInFlightNativeWrites).toBe(8);
	});

	it("falls back to conservative native settings on low-core or very heavy workloads", () => {
		const nativeLowCoreProfile = getExportBackpressureProfile({
			encodeBackend: "ffmpeg",
			width: 1280,
			height: 720,
			frameRate: 60,
			hardwareConcurrency: 4,
		});
		const nativeHeavyProfile = getExportBackpressureProfile({
			encodeBackend: "ffmpeg",
			width: 3840,
			height: 2160,
			frameRate: 60,
			hardwareConcurrency: 12,
		});

		expect(nativeLowCoreProfile.name).toBe("native-conservative");
		expect(nativeLowCoreProfile.maxDecodeQueue).toBe(8);
		expect(nativeLowCoreProfile.maxPendingFrames).toBe(16);
		expect(nativeLowCoreProfile.maxInFlightNativeWrites).toBe(2);

		expect(nativeHeavyProfile.name).toBe("native-conservative");
		expect(nativeHeavyProfile.maxDecodeQueue).toBe(8);
		expect(nativeHeavyProfile.maxPendingFrames).toBe(16);
	});
});
