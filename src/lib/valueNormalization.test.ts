import { describe, expect, it } from "vitest";
import { clamp, clampedOr, isRecord, pickFiniteNumbers } from "./valueNormalization";

describe("isRecord", () => {
	it("accepts plain objects only", () => {
		expect(isRecord({})).toBe(true);
		expect(isRecord(null)).toBe(false);
		expect(isRecord([])).toBe(false);
		expect(isRecord("x")).toBe(false);
	});
});

// Used to validate untrusted IPC payloads such as the HUD bar's drag-start rect and offset.
describe("pickFiniteNumbers", () => {
	const keys = ["x", "y"] as const;

	it("returns just the named fields when all are finite numbers", () => {
		expect(pickFiniteNumbers({ x: 1.5, y: -2, extra: "ignored" }, keys)).toEqual({
			x: 1.5,
			y: -2,
		});
	});

	it("rejects the payload when any field is missing, non-numeric or non-finite", () => {
		expect(pickFiniteNumbers({ x: 1 }, keys)).toBeNull();
		expect(pickFiniteNumbers({ x: 1, y: "2" }, keys)).toBeNull();
		expect(pickFiniteNumbers({ x: Number.NaN, y: 2 }, keys)).toBeNull();
		expect(pickFiniteNumbers({ x: 1, y: Number.POSITIVE_INFINITY }, keys)).toBeNull();
	});

	it("rejects payloads that are not objects", () => {
		expect(pickFiniteNumbers(undefined, keys)).toBeNull();
		expect(pickFiniteNumbers([1, 2], keys)).toBeNull();
		expect(pickFiniteNumbers(42, keys)).toBeNull();
	});
});

// The one clamp the modules share; the variants that behave differently keep their own named
// helper (zoom.ts clampOrMidpoint, focusUtils clampLowerBoundWins, zoomTimeline clampUnitOrCenter).
describe("clamp", () => {
	it("keeps values inside the range and pins the ones outside it to the nearest bound", () => {
		expect(clamp(0.25, 0, 1)).toBe(0.25);
		expect(clamp(-3, 0, 1)).toBe(0);
		expect(clamp(7, 0, 1)).toBe(1);
		expect(clamp(Number.POSITIVE_INFINITY, -2, 2)).toBe(2);
		expect(clamp(Number.NEGATIVE_INFINITY, -2, 2)).toBe(-2);
	});

	it("passes NaN through and lets the upper bound win on an inverted range", () => {
		expect(clamp(Number.NaN, 0, 1)).toBeNaN();
		expect(clamp(0.5, 1, 0)).toBe(0);
	});
});

describe("clampedOr", () => {
	it("clamps finite numbers and falls back for anything else", () => {
		expect(clampedOr(5, 0, 1, 0.5)).toBe(1);
		expect(clampedOr(Number.NaN, 0, 1, 0.5)).toBe(0.5);
		expect(clampedOr("1", 0, 1, 0.5)).toBe(0.5);
	});
});
