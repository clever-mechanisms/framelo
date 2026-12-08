import { describe, expect, it } from "vitest";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import {
	destinationMatches,
	EXPORT_DESTINATION_IDS,
	type ExportDestinationState,
	type ExportOutputDimensions,
	isDefaultExportSettings,
	isPortraitOutput,
	matchExportDestination,
	resolveDestinationAspectRatio,
	resolveExportDestinationSettings,
} from "./exportDestinations";
import { calculateMp4ExportDimensions, calculateMp4SourceDimensions } from "./exportDimensions";

function outputFor(
	sourceWidth: number,
	sourceHeight: number,
	aspectRatio: AspectRatio = "native",
): ExportOutputDimensions {
	const base = calculateMp4SourceDimensions(sourceWidth, sourceHeight, aspectRatio);
	return {
		medium: calculateMp4ExportDimensions(base.width, base.height, "medium"),
		good: calculateMp4ExportDimensions(base.width, base.height, "good"),
		high: calculateMp4ExportDimensions(base.width, base.height, "high"),
		source: calculateMp4ExportDimensions(base.width, base.height, "source"),
	};
}

describe("resolveExportDestinationSettings", () => {
	const dims = outputFor(2560, 1440);

	it("maps YouTube or a website to 1080p, 60 fps, Balanced, H.264", () => {
		const settings = resolveExportDestinationSettings("web", dims);
		expect(settings).toEqual({
			quality: "good",
			encodingMode: "balanced",
			frameRate: 60,
			videoCodec: "h264",
		});
		expect(dims[settings.quality]).toEqual({ width: 1920, height: 1080 });
	});

	it("gives a real 1080p export for a Retina recording", () => {
		const retina = outputFor(3024, 1964, "16:9");
		const settings = resolveExportDestinationSettings("web", retina);
		expect(retina[settings.quality]).toEqual({ width: 1920, height: 1080 });
	});

	it("keeps the original size when the recording is smaller than 1080p", () => {
		expect(resolveExportDestinationSettings("web", outputFor(640, 360)).quality).toBe("source");
		expect(resolveExportDestinationSettings("social", outputFor(1280, 720)).quality).toBe(
			"source",
		);
	});

	it("maps X or LinkedIn to 1080p, 30 fps, Smaller, H.264", () => {
		expect(resolveExportDestinationSettings("social", dims)).toEqual({
			quality: "good",
			encodingMode: "fast",
			frameRate: 30,
			videoCodec: "h264",
		});
	});

	it("maps the vertical pick to 1080 wide at 30 fps, Balanced, H.264", () => {
		const vertical = outputFor(2560, 1440, "9:16");
		const settings = resolveExportDestinationSettings("vertical", vertical);
		expect(settings).toEqual({
			quality: "good",
			encodingMode: "balanced",
			frameRate: 30,
			videoCodec: "h264",
		});
		expect(vertical[settings.quality]).toEqual({ width: 1080, height: 1920 });
	});

	it("maps Best quality to the original size, Best, 60 fps, H.264", () => {
		expect(resolveExportDestinationSettings("best", dims)).toEqual({
			quality: "source",
			encodingMode: "quality",
			frameRate: 60,
			videoCodec: "h264",
		});
	});

	it("only produces values the exporter accepts", () => {
		for (const id of EXPORT_DESTINATION_IDS) {
			if (id === "custom") continue;
			const settings = resolveExportDestinationSettings(id, dims);
			expect(["medium", "good", "high", "source"]).toContain(settings.quality);
			expect(["fast", "balanced", "quality"]).toContain(settings.encodingMode);
			expect([24, 30, 60]).toContain(settings.frameRate);
			expect(["h264", "hevc"]).toContain(settings.videoCodec);
		}
	});
});

describe("resolveDestinationAspectRatio", () => {
	const isPortrait = (shape: AspectRatio) => isPortraitOutput(outputFor(2560, 1440, shape));

	it("switches to 9:16 for the vertical pick and leaves Custom alone", () => {
		const context = {
			current: "16:9" as AspectRatio,
			projectAspectRatio: "16:9" as AspectRatio,
			isPortrait,
		};
		expect(resolveDestinationAspectRatio("vertical", context)).toBe("9:16");
		expect(resolveDestinationAspectRatio("custom", context)).toBe("16:9");
	});

	it("brings the project's shape back after the vertical pick", () => {
		const context = {
			current: "9:16" as AspectRatio,
			projectAspectRatio: "4:3" as AspectRatio,
			isPortrait,
		};
		expect(resolveDestinationAspectRatio("web", context)).toBe("4:3");
		expect(resolveDestinationAspectRatio("social", context)).toBe("4:3");
		expect(resolveDestinationAspectRatio("best", context)).toBe("4:3");
	});

	it("uses 16:9 for a widescreen pick when the project itself is vertical", () => {
		for (const projectAspectRatio of ["9:16", "4:5", "10:16"] as AspectRatio[]) {
			const context = { current: projectAspectRatio, projectAspectRatio, isPortrait };
			expect(resolveDestinationAspectRatio("web", context)).toBe("16:9");
			expect(resolveDestinationAspectRatio("social", context)).toBe("16:9");
			// Best quality keeps the project's own shape.
			expect(resolveDestinationAspectRatio("best", context)).toBe(projectAspectRatio);
		}
	});

	it("keeps a horizontal or square canvas for the widescreen picks", () => {
		for (const shape of ["16:9", "4:3", "1:1", "native"] as AspectRatio[]) {
			expect(
				resolveDestinationAspectRatio("web", {
					current: shape,
					projectAspectRatio: shape,
					isPortrait,
				}),
			).toBe(shape);
		}
	});
});

describe("matchExportDestination", () => {
	const dims = outputFor(2560, 1440);
	const state = (overrides: Partial<ExportDestinationState>): ExportDestinationState => ({
		quality: "good",
		encodingMode: "balanced",
		frameRate: 60,
		videoCodec: "h264",
		aspectRatio: "16:9",
		dimensions: dims,
		...overrides,
	});

	it("recognises each destination from the settings it sets", () => {
		for (const id of ["web", "social", "best"] as const) {
			const settings = resolveExportDestinationSettings(id, dims);
			expect(matchExportDestination(state(settings))).toBe(id);
		}
		const vertical = outputFor(2560, 1440, "9:16");
		const verticalSettings = resolveExportDestinationSettings("vertical", vertical);
		expect(
			matchExportDestination(
				state({ ...verticalSettings, aspectRatio: "9:16", dimensions: vertical }),
			),
		).toBe("vertical");
	});

	it("returns null once a controlled setting changes", () => {
		expect(matchExportDestination(state({}))).toBe("web");
		expect(matchExportDestination(state({ frameRate: 24 }))).toBeNull();
		expect(matchExportDestination(state({ videoCodec: "hevc" }))).toBeNull();
		expect(matchExportDestination(state({ quality: "high" }))).toBeNull();
	});

	it("compares the size that is exported, not the stored step", () => {
		// On a 640x360 recording 1080p exports the original size, so both read as YouTube.
		const small = outputFor(640, 360);
		expect(matchExportDestination(state({ dimensions: small, quality: "good" }))).toBe("web");
		expect(matchExportDestination(state({ dimensions: small, quality: "source" }))).toBe("web");
	});

	it("ties the widescreen and vertical picks to the canvas shape", () => {
		const vertical = outputFor(2560, 1440, "9:16");
		expect(
			destinationMatches(
				"web",
				state({ quality: "good", aspectRatio: "9:16", dimensions: vertical }),
			),
		).toBe(false);
		expect(
			destinationMatches(
				"vertical",
				state({ frameRate: 30, aspectRatio: "16:9", encodingMode: "balanced" }),
			),
		).toBe(false);
		// Best quality keeps any canvas, including vertical.
		expect(
			matchExportDestination(
				state({
					quality: "source",
					encodingMode: "quality",
					frameRate: 60,
					aspectRatio: "9:16",
					dimensions: vertical,
				}),
			),
		).toBe("best");
	});

	it("gives every preset a distinct set of values", () => {
		const seen = new Set<string>();
		for (const id of ["web", "social", "best"] as const) {
			seen.add(JSON.stringify(resolveExportDestinationSettings(id, dims)));
		}
		expect(seen.size).toBe(3);
	});
});

describe("isDefaultExportSettings", () => {
	it("recognises the settings a new user starts with", () => {
		expect(
			isDefaultExportSettings({
				quality: "source",
				encodingMode: "balanced",
				frameRate: 30,
				videoCodec: "h264",
			}),
		).toBe(true);
		expect(
			isDefaultExportSettings({
				quality: "source",
				encodingMode: "balanced",
				frameRate: 24,
				videoCodec: "h264",
			}),
		).toBe(false);
	});
});
