import { describe, expect, it } from "vitest";

import { resolveMp4ExportSettings } from "./mp4ExportSettings";

const baseOptions = {
	overrides: {},
	settings: {},
	exportQuality: "high" as const,
	exportEncodingMode: "balanced" as const,
	mp4FrameRate: 30 as const,
};

describe("resolveMp4ExportSettings", () => {
	it("uses editor defaults when neither menu settings nor overrides set them", () => {
		expect(resolveMp4ExportSettings(baseOptions)).toEqual({
			quality: "high",
			encodingMode: "balanced",
			selectedMp4FrameRate: 30,
			videoCodec: "h264",
		});
	});

	it("prefers explicit menu settings over editor defaults for normal exports", () => {
		expect(
			resolveMp4ExportSettings({
				...baseOptions,
				settings: {
					quality: "source",
					encodingMode: "quality",
					mp4FrameRate: 60,
				},
			}),
		).toEqual({
			quality: "source",
			encodingMode: "quality",
			selectedMp4FrameRate: 60,
			videoCodec: "h264",
		});
	});

	it("prefers launch overrides over menu settings", () => {
		expect(
			resolveMp4ExportSettings({
				...baseOptions,
				overrides: {
					quality: "medium",
					encodingMode: "fast",
					frameRate: 24,
				},
				settings: {
					quality: "source",
					encodingMode: "quality",
					mp4FrameRate: 60,
				},
			}),
		).toEqual({
			quality: "medium",
			encodingMode: "fast",
			selectedMp4FrameRate: 24,
			videoCodec: "h264",
		});
	});

	it("falls back from incomplete overrides to menu settings and editor defaults", () => {
		expect(
			resolveMp4ExportSettings({
				...baseOptions,
				overrides: {
					quality: "good",
				},
				settings: {
					encodingMode: "quality",
				},
			}),
		).toEqual({
			quality: "good",
			encodingMode: "quality",
			selectedMp4FrameRate: 30,
			videoCodec: "h264",
		});
	});

	it("resolves the video codec from overrides, menu, then editor preference", () => {
		expect(
			resolveMp4ExportSettings({ ...baseOptions, exportVideoCodec: "hevc" }).videoCodec,
		).toBe("hevc");
		expect(
			resolveMp4ExportSettings({
				...baseOptions,
				exportVideoCodec: "hevc",
				settings: { videoCodec: "h264" },
			}).videoCodec,
		).toBe("h264");
		expect(
			resolveMp4ExportSettings({
				...baseOptions,
				overrides: { videoCodec: "hevc" },
				settings: { videoCodec: "h264" },
			}).videoCodec,
		).toBe("hevc");
	});
});
