import { describe, expect, it } from "vitest";
import { resolveExportStartSettings } from "./exportStartSettings";

const baseOptions = {
	exportFormat: "mp4" as const,
	includeCaptionSidecar: true,
	exportEncodingMode: "balanced" as const,
	exportQuality: "good" as const,
	mp4FrameRate: 30 as const,
	exportVideoCodec: "hevc" as const,
};

describe("resolveExportStartSettings", () => {
	it("preserves MP4 dropdown settings", () => {
		expect(resolveExportStartSettings(baseOptions)).toEqual({
			format: "mp4",
			includeCaptionSidecar: true,
			encodingMode: "balanced",
			mp4FrameRate: 30,
			videoCodec: "hevc",
			quality: "good",
		});
	});

	it("renders a GIF as a silent high-quality H.264 MP4 at the GIF size", () => {
		expect(
			resolveExportStartSettings({
				...baseOptions,
				exportFormat: "gif",
				gifFrameRate: 20,
				gifSize: "1080p",
			}),
		).toEqual({
			format: "gif",
			includeCaptionSidecar: false,
			encodingMode: "quality",
			mp4FrameRate: 60,
			videoCodec: "h264",
			quality: "good",
			gif: { frameRate: 20, size: "1080p" },
		});
	});

	it("uses Cap's 720p at 15 fps GIF fallback when no GIF settings are passed", () => {
		const settings = resolveExportStartSettings({ ...baseOptions, exportFormat: "gif" });
		expect(settings.gif).toEqual({ frameRate: 15, size: "720p" });
		expect(settings.quality).toBe("medium");
		expect(settings.mp4FrameRate).toBe(30);
	});

	it("ignores GIF settings for MP4 exports", () => {
		expect(
			resolveExportStartSettings({ ...baseOptions, gifFrameRate: 10, gifSize: "1080p" }),
		).not.toHaveProperty("gif");
	});
});
