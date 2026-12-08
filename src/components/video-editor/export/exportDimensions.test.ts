import { describe, expect, it } from "vitest";
import {
	calculateMp4ExportDimensions,
	calculateMp4SourceDimensions,
	isExportQualityAvailable,
	resolveAvailableExportQuality,
	shouldDebounceMp4SupportProbe,
} from "./exportDimensions";

describe("calculateMp4SourceDimensions", () => {
	it("keeps native exports at the source dimensions", () => {
		expect(calculateMp4SourceDimensions(1920, 1080, "native")).toEqual({
			width: 1920,
			height: 1080,
		});
	});

	it("uses the cropped source bounds for native exports", () => {
		expect(
			calculateMp4SourceDimensions(320, 180, "native", {
				width: 1,
				height: 0.8,
			}),
		).toEqual({
			width: 320,
			height: 144,
		});
	});

	it("uses the rotated source bounds for 9:16 original exports", () => {
		expect(calculateMp4SourceDimensions(1920, 1080, "9:16")).toEqual({
			width: 1080,
			height: 1920,
		});
	});

	it("ignores crop bounds for fixed-aspect exports", () => {
		expect(
			calculateMp4SourceDimensions(1920, 1080, "9:16", {
				width: 0.5,
				height: 0.5,
			}),
		).toEqual({
			width: 1080,
			height: 1920,
		});
	});

	it("uses the rotated source bounds for portrait social ratios", () => {
		expect(calculateMp4SourceDimensions(1920, 1080, "4:5")).toEqual({
			width: 1080,
			height: 1350,
		});
	});

	it("keeps landscape aspect-ratio exports inside the source bounds", () => {
		expect(calculateMp4SourceDimensions(1920, 1080, "4:3")).toEqual({
			width: 1440,
			height: 1080,
		});
	});
});

describe("calculateMp4ExportDimensions", () => {
	it("normalizes odd source dimensions to even export dimensions", () => {
		const sourceDimensions = calculateMp4SourceDimensions(1919, 1079, "native");

		expect(sourceDimensions).toEqual({
			width: 1918,
			height: 1078,
		});
		expect(
			calculateMp4ExportDimensions(sourceDimensions.width, sourceDimensions.height, "source"),
		).toEqual({
			width: 1918,
			height: 1078,
		});
		expect(
			calculateMp4ExportDimensions(sourceDimensions.width, sourceDimensions.height, "medium"),
		).toEqual({
			width: 1280,
			height: 720,
		});
	});

	it("maps the steps to 720p, 1080p and 1440p on the short side", () => {
		// A 3024x1964 MacBook recording on a 16:9 canvas.
		const canvas = calculateMp4SourceDimensions(3024, 1964, "16:9");
		expect(canvas).toEqual({ width: 3024, height: 1700 });
		expect(calculateMp4ExportDimensions(canvas.width, canvas.height, "medium")).toEqual({
			width: 1280,
			height: 720,
		});
		expect(calculateMp4ExportDimensions(canvas.width, canvas.height, "good")).toEqual({
			width: 1920,
			height: 1080,
		});
		expect(calculateMp4ExportDimensions(canvas.width, canvas.height, "high")).toEqual({
			width: 2562,
			height: 1440,
		});
		expect(calculateMp4ExportDimensions(2560, 1440, "good")).toEqual({
			width: 1920,
			height: 1080,
		});
		expect(calculateMp4ExportDimensions(2560, 1440, "high")).toEqual({
			width: 2560,
			height: 1440,
		});
	});

	it("never upscales: a step above the canvas size keeps the original size", () => {
		expect(isExportQualityAvailable(640, 360, "medium")).toBe(false);
		expect(isExportQualityAvailable(640, 360, "source")).toBe(true);
		expect(isExportQualityAvailable(1920, 1080, "good")).toBe(true);
		expect(isExportQualityAvailable(1920, 1080, "high")).toBe(false);
		expect(calculateMp4ExportDimensions(640, 360, "good")).toEqual({ width: 640, height: 360 });
		expect(resolveAvailableExportQuality(640, 360, "good")).toBe("source");
		expect(resolveAvailableExportQuality(1920, 1080, "good")).toBe("good");
	});

	it("measures portrait canvases by their width", () => {
		const sourceDimensions = calculateMp4SourceDimensions(1920, 1080, "9:16");

		expect(
			calculateMp4ExportDimensions(sourceDimensions.width, sourceDimensions.height, "source"),
		).toEqual({
			width: 1080,
			height: 1920,
		});
		expect(
			calculateMp4ExportDimensions(sourceDimensions.width, sourceDimensions.height, "medium"),
		).toEqual({
			width: 720,
			height: 1280,
		});
	});
});

describe("shouldDebounceMp4SupportProbe", () => {
	const baseSnapshot = {
		sourceWidth: 1920,
		sourceHeight: 1080,
		targetWidth: 1920,
		targetHeight: 1080,
		aspectRatio: "native" as const,
		frameRate: 30 as const,
	};

	it("debounces only native crop-driven target changes", () => {
		expect(
			shouldDebounceMp4SupportProbe(baseSnapshot, {
				...baseSnapshot,
				targetHeight: 864,
			}),
		).toBe(true);
	});

	it("keeps non-crop probe changes immediate", () => {
		expect(shouldDebounceMp4SupportProbe(null, baseSnapshot)).toBe(false);
		expect(
			shouldDebounceMp4SupportProbe(baseSnapshot, {
				...baseSnapshot,
				frameRate: 60,
			}),
		).toBe(false);
		expect(
			shouldDebounceMp4SupportProbe(baseSnapshot, {
				...baseSnapshot,
				sourceWidth: 1280,
				sourceHeight: 720,
				targetWidth: 1280,
				targetHeight: 720,
			}),
		).toBe(false);
		expect(
			shouldDebounceMp4SupportProbe(baseSnapshot, {
				...baseSnapshot,
				aspectRatio: "16:9",
			}),
		).toBe(false);
	});
});
