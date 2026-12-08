import { describe, expect, it } from "vitest";
import { getMp4ExportBitrate, getSourceQualityBitrate } from "./exportBitrate";

describe("export bitrate policy", () => {
	it("uses the web-delivery source-quality caps", () => {
		expect(getSourceQualityBitrate(1280, 720)).toBe(8_000_000);
		expect(getSourceQualityBitrate(1920, 1080)).toBe(12_000_000);
		expect(getSourceQualityBitrate(3840, 2160)).toBe(45_000_000);
		expect(
			getMp4ExportBitrate({
				width: 1920,
				height: 1080,
				frameRate: 30,
				quality: "source",
				encodingMode: "quality",
			}),
		).toBe(12_000_000);
		expect(
			getMp4ExportBitrate({
				width: 1920,
				height: 1080,
				frameRate: 30,
				quality: "source",
				encodingMode: "balanced",
			}),
		).toBe(9_600_000);
	});

	it("raises high-resolution 60fps source-quality exports above the 30fps budget", () => {
		const sharedOptions = {
			width: 2560,
			height: 1440,
			quality: "source" as const,
			encodingMode: "quality" as const,
		};

		const thirtyFpsBitrate = getMp4ExportBitrate({
			...sharedOptions,
			frameRate: 30,
		});
		const sixtyFpsBitrate = getMp4ExportBitrate({
			...sharedOptions,
			frameRate: 60,
		});

		expect(thirtyFpsBitrate).toBe(20_555_556);
		expect(sixtyFpsBitrate).toBeGreaterThan(thirtyFpsBitrate);
		expect(sixtyFpsBitrate).toBe(29_069_946);
	});

	it("keeps source exports high enough for screen text", () => {
		expect(
			getMp4ExportBitrate({
				width: 1920,
				height: 1080,
				frameRate: 30,
				quality: "source",
				encodingMode: "balanced",
			}),
		).toBe(9_600_000);
		expect(
			getMp4ExportBitrate({
				width: 1920,
				height: 1080,
				frameRate: 30,
				quality: "source",
				encodingMode: "quality",
			}),
		).toBe(12_000_000);
	});

	it("scales quality source exports at 60fps", () => {
		const sharedOptions = {
			width: 1920,
			height: 1080,
			quality: "source" as const,
			encodingMode: "quality" as const,
		};

		const thirtyFpsBitrate = getMp4ExportBitrate({
			...sharedOptions,
			frameRate: 30,
		});
		const sixtyFpsBitrate = getMp4ExportBitrate({
			...sharedOptions,
			frameRate: 60,
		});

		expect(thirtyFpsBitrate).toBe(12_000_000);
		expect(sixtyFpsBitrate).toBeGreaterThan(thirtyFpsBitrate);
		expect(sixtyFpsBitrate).toBe(16_970_563);
	});

	it("does not raise fast exports when the requested bitrate is already lower than the cap", () => {
		expect(
			getMp4ExportBitrate({
				width: 1920,
				height: 1080,
				frameRate: 30,
				quality: "source",
				encodingMode: "fast",
			}),
		).toBe(6_000_000);
	});

	it("scales source exports with output pixel rate", () => {
		expect(
			getMp4ExportBitrate({
				width: 3840,
				height: 2160,
				frameRate: 30,
				quality: "source",
				encodingMode: "quality",
			}),
		).toBe(45_000_000);
	});

	it("gives HEVC exports 70% of the H.264 bitrate", () => {
		const options = {
			width: 2560,
			height: 1440,
			frameRate: 30,
			quality: "source",
			encodingMode: "balanced",
		} as const;
		const h264 = getMp4ExportBitrate(options);
		expect(h264).toBe(16_444_445);
		expect(getMp4ExportBitrate({ ...options, videoCodec: "h264" })).toBe(h264);
		expect(getMp4ExportBitrate({ ...options, videoCodec: "hevc" })).toBe(11_511_111);
		expect(
			getMp4ExportBitrate({
				width: 640,
				height: 360,
				frameRate: 30,
				quality: "medium",
				encodingMode: "fast",
				videoCodec: "hevc",
			}),
		).toBe(2_000_000);
	});
});
