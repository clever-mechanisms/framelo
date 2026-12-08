import { describe, expect, it } from "vitest";
import { crapScore, functionLineCoverage, parseLcov, totalLineCoverage } from "./coverage.mjs";
import { attachCoverage, metricGates, violatesRule } from "./gates.mjs";

const LCOV = [
	"TN:",
	"SF:/repo/src/a.ts",
	"DA:1,1",
	"DA:2,0",
	"DA:3,1",
	"DA:4,0",
	"DA:5,1",
	"LF:5",
	"LH:3",
	"end_of_record",
	"SF:src/b.ts",
	"DA:1,0",
	"end_of_record",
].join("\n");

describe("lcov", () => {
	const files = parseLcov(LCOV, "/repo");

	it("keys records by repo-relative path", () => {
		expect([...files.keys()]).toEqual(["src/a.ts", "src/b.ts"]);
		expect(files.get("src/a.ts").lines.get(2)).toBe(0);
	});

	it("totals LF/LH, falling back to DA records", () => {
		expect(totalLineCoverage(files)).toEqual({ found: 6, hit: 3, percent: 50 });
	});

	it("measures a function's own lines, skipping nested functions' interiors", () => {
		const record = files.get("src/a.ts");
		expect(functionLineCoverage({ startLine: 1, endLine: 5 }, record)).toBe(0.6);
		// line 3 is inside the nested function (2..4): lines 1, 2, 4, 5 → 2 of 4 hit
		expect(
			functionLineCoverage({ startLine: 1, endLine: 5, nestedRanges: [[2, 4]] }, record),
		).toBe(0.5);
	});

	it("treats a file missing from lcov as uncovered and a range without code as unknown", () => {
		expect(functionLineCoverage({ startLine: 1, endLine: 2 }, undefined)).toBe(0);
		expect(
			functionLineCoverage({ startLine: 7, endLine: 9 }, files.get("src/a.ts")),
		).toBeNull();
	});
});

describe("CRAP", () => {
	it("is comp² × (1 − cov)³ + comp", () => {
		expect(crapScore(10, 0)).toBe(110);
		expect(crapScore(10, 1)).toBe(10);
		expect(crapScore(5, 0.5)).toBe(8.125);
	});

	it("is attached per function, except for excluded paths", () => {
		const analysed = [
			{
				file: "src/a.ts",
				functions: [{ startLine: 1, endLine: 5, nestedRanges: [], cyclomatic: 4 }],
			},
			{
				file: "scripts/x.mjs",
				functions: [{ startLine: 1, endLine: 2, nestedRanges: [], cyclomatic: 9 }],
			},
		];
		attachCoverage(analysed, parseLcov(LCOV, "/repo"), {
			lessThan: 25,
			exclude: ["scripts/**"],
		});
		// cov 0.6 → 16 × 0.064 + 4 = 5.024
		expect(analysed[0].functions[0]).toMatchObject({ coverage: 0.6, crap: 5.02 });
		expect(analysed[1].functions[0]).toMatchObject({ coverage: null, crap: null });
	});
});

describe("gate rules", () => {
	it("compares with max, lessThan and greaterThan", () => {
		expect(violatesRule(21, { max: 21 })).toBe(false);
		expect(violatesRule(22, { max: 21 })).toBe(true);
		expect(violatesRule(80, { lessThan: 80 })).toBe(true);
		expect(violatesRule(79.9, { lessThan: 80 })).toBe(false);
		expect(violatesRule(80, { greaterThan: 80 })).toBe(true);
		expect(violatesRule(80.1, { greaterThan: 80 })).toBe(false);
	});
});

describe("CRAP gate", () => {
	const GATES = {
		cyclomatic: { max: 21 },
		cognitive: { max: 15 },
		halsteadDifficulty: { lessThan: 80 },
		fileNcloc: { lessThan: 500 },
		crap: { lessThan: 25 },
	};
	const fn = (name, crap) => ({
		name,
		startLine: 1,
		cyclomatic: 1,
		cognitive: 0,
		halstead: { difficulty: 1 },
		crap,
	});
	const files = [
		{ file: "src/a.ts", ncloc: 10, functions: [fn("old", 56), fn("fresh", 30), fn("fine", 3)] },
	];
	const crapGate = (options) =>
		metricGates(files, GATES, options).find((gate) => gate.name === "crap");

	it("fails only on functions missing from the accepted list and names stale entries", () => {
		const gate = crapGate({
			crapAccepted: [
				{ file: "src/a.ts", name: "old" },
				{ file: "src/a.ts", name: "fine" },
			],
		});
		expect(gate).toMatchObject({ status: "fail", count: 1, accepted: 1 });
		expect(gate.violations.map((violation) => violation.name)).toEqual(["fresh"]);
		expect(gate.stale).toEqual([{ file: "src/a.ts", name: "fine" }]);
	});

	it("accepts one function per entry, so same-named functions need an entry each", () => {
		const callbacks = [
			{
				file: "src/b.ts",
				ncloc: 10,
				functions: [fn("callback", 40), fn("callback", 50), fn("callback", 60)],
			},
		];
		const gateFor = (crapAccepted) =>
			metricGates(callbacks, GATES, { crapAccepted }).find((gate) => gate.name === "crap");
		const entry = { file: "src/b.ts", name: "callback" };

		expect(gateFor([entry])).toMatchObject({
			status: "fail",
			count: 2,
			accepted: 1,
			stale: [],
		});
		expect(gateFor([entry, { ...entry }, { ...entry }])).toMatchObject({
			status: "pass",
			accepted: 3,
			stale: [],
		});
		expect(gateFor([entry, { ...entry }, { ...entry }, { ...entry }])).toMatchObject({
			status: "pass",
			accepted: 3,
			stale: [entry],
		});
	});

	it("is skipped when the coverage data doesn't match the sources", () => {
		expect(crapGate({ coverageNote: "stale" })).toMatchObject({
			status: "skip",
			count: 0,
			note: "stale",
		});
	});
});
