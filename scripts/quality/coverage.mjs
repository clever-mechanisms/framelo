// lcov parsing, per-function line coverage and CRAP scores.
import path from "node:path";

/**
 * Parses lcov text into `Map<repoRelativePath, { lines: Map<line, hits>, found, hit }>`.
 * `found`/`hit` come from LF/LH when present, else from the DA records.
 */
export function parseLcov(text, root) {
	const files = new Map();
	let current = null;
	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim();
		if (line.startsWith("SF:")) {
			const source = line.slice(3);
			const relative = path.isAbsolute(source) ? path.relative(root, source) : source;
			current = { lines: new Map(), found: null, hit: null };
			files.set(relative.split(path.sep).join("/"), current);
		} else if (current && line.startsWith("DA:")) {
			const [lineNumber, hits] = line.slice(3).split(",");
			current.lines.set(Number(lineNumber), Number(hits));
		} else if (current && line.startsWith("LF:")) {
			current.found = Number(line.slice(3));
		} else if (current && line.startsWith("LH:")) {
			current.hit = Number(line.slice(3));
		} else if (line === "end_of_record") {
			current = null;
		}
	}
	for (const record of files.values()) {
		record.found ??= record.lines.size;
		record.hit ??= [...record.lines.values()].filter((hits) => hits > 0).length;
	}
	return files;
}

/** Overall line coverage (percent) across every lcov record. */
export function totalLineCoverage(lcovFiles) {
	let found = 0;
	let hit = 0;
	for (const record of lcovFiles.values()) {
		found += record.found;
		hit += record.hit;
	}
	return { found, hit, percent: found === 0 ? 0 : (hit / found) * 100 };
}

function isInsideNested(line, nestedRanges) {
	return nestedRanges.some(([start, end]) => line > start && line < end);
}

/**
 * Line coverage (0..1) of a function's own lines: instrumented lines in its range, minus the
 * interior lines of functions nested in it (their first/last lines are shared with the
 * parent). A file absent from lcov was never loaded by a test: coverage 0. A function with
 * no instrumented lines of its own gets `null`.
 */
export function functionLineCoverage(fn, lcovRecord) {
	if (!lcovRecord) return 0;
	let found = 0;
	let hit = 0;
	for (let line = fn.startLine; line <= fn.endLine; line++) {
		const hits = lcovRecord.lines.get(line);
		if (hits === undefined || isInsideNested(line, fn.nestedRanges ?? [])) continue;
		found++;
		if (hits > 0) hit++;
	}
	return found === 0 ? null : hit / found;
}

/** CRAP(m) = comp(m)² × (1 − cov(m))³ + comp(m), with cov in 0..1. */
export function crapScore(complexity, coverage) {
	const uncovered = 1 - coverage;
	return complexity * complexity * uncovered ** 3 + complexity;
}
