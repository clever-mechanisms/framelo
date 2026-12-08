import { describe, expect, it } from "vitest";
import { AUDIO_BITRATE } from "@/lib/exporter/audioProcessorShared";
import { getMp4ExportBitrate } from "@/lib/exporter/exportBitrate";
import type { ClipRegion } from "@/lib/scene/model/clips";
import {
	estimateExportSizeBytes,
	formatExportDuration,
	formatExportSize,
	getExportOutputDurationMs,
} from "./exportEstimate";

const clip = (startMs: number, endMs: number, speed = 1): ClipRegion => ({
	id: `clip-${startMs}`,
	startMs,
	endMs,
	speed,
});

describe("getExportOutputDurationMs", () => {
	it("adds up clip lengths on the timeline", () => {
		expect(getExportOutputDurationMs([clip(0, 4000), clip(4000, 6500, 2)])).toBe(6500);
	});

	it("has no estimate without clips or with legacy speed regions", () => {
		expect(getExportOutputDurationMs([])).toBeNull();
		expect(
			getExportOutputDurationMs(
				[clip(0, 4000)],
				[{ id: "speed-1", startMs: 0, endMs: 1000, speed: 2 }],
			),
		).toBeNull();
	});
});

describe("estimateExportSizeBytes", () => {
	it("uses the export bitrate plus the audio track over the output length", () => {
		const options = {
			width: 1920,
			height: 1080,
			frameRate: 30 as const,
			quality: "good" as const,
			encodingMode: "balanced" as const,
			videoCodec: "h264" as const,
		};
		const bitrate = getMp4ExportBitrate(options);
		expect(estimateExportSizeBytes({ ...options, durationMs: 10_000 })).toBe(
			Math.round(((bitrate + AUDIO_BITRATE) * 10) / 8),
		);
	});

	it("shrinks with Smaller and HEVC", () => {
		const base = {
			width: 1920,
			height: 1080,
			frameRate: 30 as const,
			quality: "good" as const,
			durationMs: 60_000,
		};
		const balanced = estimateExportSizeBytes({
			...base,
			encodingMode: "balanced",
			videoCodec: "h264",
		});
		const smaller = estimateExportSizeBytes({
			...base,
			encodingMode: "fast",
			videoCodec: "h264",
		});
		const hevc = estimateExportSizeBytes({
			...base,
			encodingMode: "balanced",
			videoCodec: "hevc",
		});
		expect(smaller).toBeLessThan(balanced as number);
		expect(hevc).toBeLessThan(balanced as number);
	});

	it("returns null when the length is unknown", () => {
		expect(
			estimateExportSizeBytes({
				width: 1920,
				height: 1080,
				frameRate: 30,
				quality: "good",
				encodingMode: "balanced",
				videoCodec: "h264",
				durationMs: null,
			}),
		).toBeNull();
	});
});

describe("formatting", () => {
	it("formats sizes in MB and GB", () => {
		expect(formatExportSize(38_400_000, "en")).toBe("38 MB");
		expect(formatExportSize(4_250_000, "en")).toBe("4.3 MB");
		expect(formatExportSize(1_250_000_000, "en")).toBe("1.3 GB");
	});

	it("formats durations as m:ss or h:mm:ss", () => {
		expect(formatExportDuration(42_000)).toBe("0:42");
		expect(formatExportDuration(725_400)).toBe("12:05");
		expect(formatExportDuration(3_723_000)).toBe("1:02:03");
	});
});
