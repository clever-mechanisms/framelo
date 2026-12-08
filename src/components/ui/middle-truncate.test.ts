import { describe, expect, it } from "vitest";
import { fitMiddleTruncate, middleTruncateTail } from "./middle-truncate";

// One unit per character: a width is the number of characters that fit.
const measure = (value: string) => value.length;

describe("middleTruncateTail", () => {
	it("keeps the last word and the extension", () => {
		expect(middleTruncateTail("A rather long project name for testing.mp4")).toBe(
			"testing.mp4",
		);
		expect(middleTruncateTail("Screen Recording 2026-10-22 at 10.15.32.mov")).toBe(
			"10.15.32.mov",
		);
		expect(middleTruncateTail("my_export_final.webm")).toBe("final.webm");
	});

	it("keeps only the end of a very long last word", () => {
		expect(middleTruncateTail("Supercalifragilisticexpialidocious.mp4")).toBe("ocious.mp4");
	});
});

describe("fitMiddleTruncate", () => {
	const name = "A rather long project name for testing.mp4";

	it("leaves a name that fits alone", () => {
		expect(fitMiddleTruncate(name, name.length, measure)).toBe(name);
	});

	it("cuts the middle, with the ellipsis right against both parts", () => {
		const fitted = fitMiddleTruncate(name, 30, measure);
		expect(fitted).toBe("A rather long proj…testing.mp4");
		expect(fitted).toHaveLength(30);
	});

	it("drops a space before the ellipsis", () => {
		// "A rather long " fits; the trailing space is not left before the ellipsis.
		expect(fitMiddleTruncate(name, 26, measure)).toBe("A rather long…testing.mp4");
	});

	it("falls back to the plain name when the tail alone does not fit", () => {
		expect(fitMiddleTruncate(name, 8, measure)).toBe(name);
	});
});
