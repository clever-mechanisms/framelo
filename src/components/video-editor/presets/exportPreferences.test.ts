import { describe, expect, it } from "vitest";
import {
	normalizeExportFormat,
	normalizeExportPreferences,
	normalizeExportVideoCodec,
} from "./exportPreferences";

describe("exportPreferences", () => {
	it("normalizes a legacy GIF export format to MP4", () => {
		expect(normalizeExportFormat("gif")).toBe("mp4");
		expect(normalizeExportFormat(undefined)).toBe("mp4");
		expect(normalizeExportFormat("mp4")).toBe("mp4");
	});

	it("drops legacy GIF options when normalizing persisted preferences", () => {
		const normalized = normalizeExportPreferences({
			exportFormat: "gif",
			gifFrameRate: 20,
			gifLoop: false,
			gifSizePreset: "large",
			exportQuality: "good",
		} as unknown as Parameters<typeof normalizeExportPreferences>[0]);

		expect(normalized.exportFormat).toBe("mp4");
		expect(normalized.exportQuality).toBe("good");
		expect(normalized).not.toHaveProperty("gifFrameRate");
		expect(normalized).not.toHaveProperty("gifLoop");
		expect(normalized).not.toHaveProperty("gifSizePreset");
	});

	it("defaults the video codec to H.264 and keeps an explicit HEVC opt-in", () => {
		expect(normalizeExportPreferences({}).exportVideoCodec).toBe("h264");
		expect(normalizeExportPreferences({ exportVideoCodec: "hevc" }).exportVideoCodec).toBe(
			"hevc",
		);
		expect(normalizeExportVideoCodec("av1")).toBe("h264");
	});

	it("gives preferences saved before GIF export returned Cap's GIF defaults", () => {
		const normalized = normalizeExportPreferences({
			exportQuality: "high",
			mp4FrameRate: 60,
		});
		expect(normalized.gifExportFrameRate).toBe(15);
		expect(normalized.gifExportSize).toBe("720p");
		expect(normalized.exportQuality).toBe("high");
		expect(normalized.mp4FrameRate).toBe(60);
	});

	it("keeps saved GIF settings and repairs invalid ones", () => {
		expect(
			normalizeExportPreferences({ gifExportFrameRate: 25, gifExportSize: "1080p" }),
		).toMatchObject({ gifExportFrameRate: 25, gifExportSize: "1080p", exportFormat: "mp4" });
		expect(
			normalizeExportPreferences({
				gifExportFrameRate: 60,
				gifExportSize: "original",
			} as unknown as Parameters<typeof normalizeExportPreferences>[0]),
		).toMatchObject({ gifExportFrameRate: 15, gifExportSize: "720p" });
	});

	it("never writes GIF preferences into project files", async () => {
		const { createProjectData, normalizeProjectEditor } = await import(
			"@/lib/project/projectPersistence"
		);
		const editor = { wallpaper: "#112233", gifExportFrameRate: 30, gifExportSize: "1080p" };
		const saved = createProjectData("/clip.mp4", editor).editor;
		expect(saved).not.toHaveProperty("gifExportFrameRate");
		expect(saved).not.toHaveProperty("gifExportSize");
		expect(normalizeProjectEditor(editor)).not.toHaveProperty("gifExportFrameRate");
	});
});
