import { describe, expect, it } from "vitest";
import { foldLcovBranches } from "./foldBranches.mjs";

const at = (line, column) => ({ line, column });
const range = (line, startColumn, endColumn) => ({
	start: at(line, startColumn),
	end: at(line, endColumn),
});
const none = { start: { line: null, column: null }, end: { line: null, column: null } };

// `if (letter) return letter[1];` on line 90 as the dev server maps it (end column 30) and as the
// e2e bundle maps it (end column 29), plus a different branch on line 92.
const coverage = {
	"src/keys.ts": {
		branchMap: {
			0: { type: "IfStatement", loc: range(90, 1, 30), locations: [range(90, 13, 30), none] },
			1: { type: "IfStatement", loc: range(90, 1, 29), locations: [range(90, 13, 29), none] },
			2: { type: "IfStatement", loc: range(92, 1, 28), locations: [range(92, 12, 28), none] },
		},
		b: { 0: [3, 0], 1: [2, 4], 2: [0, 5] },
	},
};

const lcov = [
	"TN:",
	"SF:src/keys.ts",
	"DA:90,7",
	"LF:1",
	"LH:1",
	"BRDA:90,0,0,3",
	"BRDA:90,0,1,0",
	"BRDA:90,1,0,2",
	"BRDA:90,1,1,4",
	"BRDA:92,2,0,0",
	"BRDA:92,2,1,5",
	"BRF:6",
	"BRH:4",
	"end_of_record",
	"SF:src/other.ts",
	"BRDA:1,0,0,1",
	"BRF:1",
	"BRH:1",
	"end_of_record",
	"",
].join("\n");

describe("foldLcovBranches", () => {
	it("counts a branch mapped twice by two builds once, adding up its hits", () => {
		const { lcov: folded, branchTotals } = foldLcovBranches(lcov, coverage);
		expect(folded.split("\n").slice(0, 13)).toEqual([
			"TN:",
			"SF:src/keys.ts",
			"DA:90,7",
			"LF:1",
			"LH:1",
			"BRDA:90,0,0,5",
			"BRDA:90,0,1,4",
			"BRDA:92,2,0,0",
			"BRDA:92,2,1,5",
			"BRF:4",
			"BRH:3",
			"end_of_record",
			"SF:src/other.ts",
		]);
		expect(branchTotals.get("src/keys.ts")).toEqual({ covered: 3, total: 4 });
	});

	it("leaves files without istanbul data untouched", () => {
		const { lcov: folded, branchTotals } = foldLcovBranches(lcov, coverage);
		expect(folded.split("\n").slice(12)).toEqual(lcov.split("\n").slice(14));
		expect(branchTotals.has("src/other.ts")).toBe(false);
	});
});
