import { describe, expect, it } from "vitest";

import {
	buildAnnexBVideoEncoderConfig,
	getHevcMp4Codec,
	getOrderedSupportedMp4EncoderCandidates,
	getVideoCodecFamily,
} from "./mp4Support";

describe("getOrderedSupportedMp4EncoderCandidates", () => {
	it("keeps hardware candidates ahead of a preferred software hint", () => {
		const candidates = getOrderedSupportedMp4EncoderCandidates({
			codec: "avc1.640033",
			preferredEncoderPath: {
				codec: "avc1.640033",
				hardwareAcceleration: "prefer-software",
			},
		});

		expect(candidates[0]).toEqual({
			codec: "avc1.640033",
			hardwareAcceleration: "prefer-hardware",
		});
		expect(candidates[1]).toEqual({
			codec: "avc1.4d4033",
			hardwareAcceleration: "prefer-hardware",
		});
		expect(candidates).toContainEqual({
			codec: "avc1.640033",
			hardwareAcceleration: "prefer-software",
		});
		expect(
			candidates.findIndex((candidate) => {
				return (
					candidate.codec === "avc1.640033" &&
					candidate.hardwareAcceleration === "prefer-software"
				);
			}),
		).toBeGreaterThan(
			candidates.findIndex((candidate) => {
				return (
					candidate.codec === "avc1.42001f" &&
					candidate.hardwareAcceleration === "prefer-hardware"
				);
			}),
		);
	});

	it("preserves a preferred hardware path at the front of the list", () => {
		const candidates = getOrderedSupportedMp4EncoderCandidates({
			codec: "avc1.640033",
			preferredEncoderPath: {
				codec: "avc1.4d401f",
				hardwareAcceleration: "prefer-hardware",
			},
		});

		expect(candidates[0]).toEqual({
			codec: "avc1.4d401f",
			hardwareAcceleration: "prefer-hardware",
		});
	});
});

describe("HEVC export codec helpers", () => {
	it("picks the smallest HEVC Main level that fits the output", () => {
		expect(getHevcMp4Codec(1920, 1080, 30)).toBe("hvc1.1.6.L123.B0");
		expect(getHevcMp4Codec(2560, 1440, 30)).toBe("hvc1.1.6.L153.B0");
		expect(getHevcMp4Codec(3840, 2160, 60)).toBe("hvc1.1.6.L153.B0");
		expect(getHevcMp4Codec(3840, 2160, 120)).toBe("hvc1.1.6.L156.B0");
		expect(getHevcMp4Codec(5120, 2880, 30)).toBe("hvc1.1.6.L183.B0");
	});

	it("builds Annex B stream configs for both codecs", () => {
		const shared = {
			width: 2560,
			height: 1440,
			frameRate: 30,
			bitrate: 11_511_111,
			hardwareAcceleration: "prefer-hardware",
		} as const;
		expect(buildAnnexBVideoEncoderConfig({ ...shared, videoCodec: "h264" })).toEqual({
			codec: "avc1.640034",
			width: 2560,
			height: 1440,
			bitrate: 11_511_111,
			framerate: 30,
			hardwareAcceleration: "prefer-hardware",
			avc: { format: "annexb" },
		});
		expect(buildAnnexBVideoEncoderConfig({ ...shared, videoCodec: "hevc" })).toEqual({
			codec: "hvc1.1.6.L153.B0",
			width: 2560,
			height: 1440,
			bitrate: 11_511_111,
			framerate: 30,
			hardwareAcceleration: "prefer-hardware",
			hevc: { format: "annexb" },
		});
	});

	it("maps codec strings to codec families", () => {
		expect(getVideoCodecFamily("hvc1.1.6.L153.B0")).toBe("hevc");
		expect(getVideoCodecFamily("hev1.1.6.L153.B0")).toBe("hevc");
		expect(getVideoCodecFamily("avc1.640033")).toBe("h264");
	});
});
