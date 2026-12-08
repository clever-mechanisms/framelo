import { describe, expect, it } from "vitest";
import {
	DEFAULT_GIF_FRAME_RATE,
	DEFAULT_GIF_SIZE,
	GIF_FRAME_RATES,
	GIF_LOOP_FOREVER,
	GIF_SIZES,
	getGifExportFileName,
	gifSizeToExportQuality,
	isGifFrameRate,
	normalizeGifFrameRate,
	normalizeGifSize,
	resolveGifIntermediateFrameRate,
} from "./gifExport";
import { MP4_FRAME_RATES } from "./types";

describe("gifExport constants (Cap ExportPage GIF options)", () => {
	it("keeps Cap's frame rates, sizes, fallback and infinite loop", () => {
		expect(GIF_FRAME_RATES).toEqual([10, 15, 20, 25, 30]);
		expect(GIF_SIZES).toEqual(["720p", "1080p"]);
		expect(DEFAULT_GIF_FRAME_RATE).toBe(15);
		expect(DEFAULT_GIF_SIZE).toBe("720p");
		expect(GIF_LOOP_FOREVER).toBe(0);
	});
});

describe("normalizeGifFrameRate / normalizeGifSize", () => {
	it("keeps valid values", () => {
		for (const rate of GIF_FRAME_RATES) expect(normalizeGifFrameRate(rate)).toBe(rate);
		expect(normalizeGifSize("1080p")).toBe("1080p");
		expect(normalizeGifSize("720p")).toBe("720p");
	});

	it("falls back to 720p at 15 fps for missing, legacy or malformed values", () => {
		for (const value of [undefined, null, 0, 12, 60, "15", Number.NaN, 15.5]) {
			expect(normalizeGifFrameRate(value)).toBe(15);
			expect(isGifFrameRate(value)).toBe(false);
		}
		for (const value of [undefined, "medium", "large", "original", "4k", 1080]) {
			expect(normalizeGifSize(value)).toBe("720p");
		}
	});
});

describe("resolveGifIntermediateFrameRate", () => {
	it("renders at the lowest MP4 rate that is a whole multiple of the GIF rate", () => {
		expect(GIF_FRAME_RATES.map(resolveGifIntermediateFrameRate)).toEqual([30, 30, 60, 30, 30]);
	});

	it("always returns a valid MP4 export rate and is deterministic", () => {
		for (const rate of GIF_FRAME_RATES) {
			const first = resolveGifIntermediateFrameRate(rate);
			expect(MP4_FRAME_RATES).toContain(first);
			expect(first).toBeGreaterThanOrEqual(rate);
			expect(resolveGifIntermediateFrameRate(rate)).toBe(first);
		}
	});
});

describe("gifSizeToExportQuality", () => {
	it("maps the GIF sizes onto the MP4 720p and 1080p resolution steps", () => {
		expect(gifSizeToExportQuality("720p")).toBe("medium");
		expect(gifSizeToExportQuality("1080p")).toBe("good");
	});
});

it("names GIF exports like MP4 exports", () => {
	expect(getGifExportFileName(1234)).toBe("export-1234.gif");
});
