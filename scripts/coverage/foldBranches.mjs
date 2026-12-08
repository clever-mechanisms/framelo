// MCR merges a branch from two builds only when both map it to exactly the same source range. The
// e2e bundles (rollup over esbuild) map a branch's end a column or two short of where vitest and
// the Vite dev server put it, so every branch the Electron suite loaded was counted twice: an
// `if (x)` became four conditions, two of them never hit. This folds those copies back into one
// branch before Sonar reads coverage/lcov.info. Same type, same start and same arm starts is the
// same branch; the arms' hits are added up like MCR adds up exact matches.

function position(loc) {
	return loc?.start?.line == null ? "-" : `${loc.start.line}:${loc.start.column}`;
}

function branchKey(branch) {
	return [branch.type, position(branch.loc), ...branch.locations.map(position)].join("|");
}

/**
 * For one istanbul file coverage: Map<kept block id, summed arm hits>, in block order. A block
 * missing from the map is a copy of an earlier one.
 */
function foldFileBranches(fileCoverage) {
	const kept = new Map();
	const blockByKey = new Map();
	for (const [block, branch] of Object.entries(fileCoverage.branchMap)) {
		const hits = fileCoverage.b[block] ?? [];
		const key = branchKey(branch);
		const original = blockByKey.get(key);
		const counts = original === undefined ? undefined : kept.get(original);
		if (counts && counts.length === hits.length) {
			hits.forEach((count, arm) => {
				counts[arm] += count;
			});
			continue;
		}
		blockByKey.set(key, block);
		kept.set(block, [...hits]);
	}
	return kept;
}

function branchRecords(kept) {
	const records = [];
	for (const [block, counts] of kept) {
		counts.forEach((count, arm) => {
			records.push({ block, arm, count });
		});
	}
	return records;
}

/** Rewrites one lcov record's BRDA/BRF/BRH lines from the folded branches. */
function foldRecord(lines, kept) {
	const lineOfBlock = new Map();
	for (const line of lines) {
		if (!line.startsWith("BRDA:")) continue;
		const [lineNumber, block] = line.slice(5).split(",");
		if (!lineOfBlock.has(block)) lineOfBlock.set(block, lineNumber);
	}
	const records = branchRecords(kept).filter(({ block }) => lineOfBlock.has(block));
	const branchLines = records.map(
		({ block, arm, count }) => `BRDA:${lineOfBlock.get(block)},${block},${arm},${count}`,
	);
	const hit = records.filter(({ count }) => count > 0).length;
	const out = [];
	for (const line of lines) {
		if (line.startsWith("BRDA:") || line.startsWith("BRH:")) continue;
		if (line.startsWith("BRF:")) {
			out.push(...branchLines, `BRF:${records.length}`, `BRH:${hit}`);
		} else {
			out.push(line);
		}
	}
	return { lines: out, branches: { covered: hit, total: records.length } };
}

/**
 * Folds duplicate branches in lcov text, given MCR's istanbul JSON for the same run. Returns the
 * new lcov text and the folded branch totals per source path.
 */
export function foldLcovBranches(lcovText, istanbulCoverage) {
	const output = [];
	const branchTotals = new Map();
	let record = null;
	for (const line of lcovText.split("\n")) {
		if (line.startsWith("SF:")) record = { path: line.slice(3), lines: [] };
		if (!record) {
			output.push(line);
			continue;
		}
		record.lines.push(line);
		if (line !== "end_of_record") continue;
		const coverage = istanbulCoverage[record.path];
		if (coverage) {
			const folded = foldRecord(record.lines, foldFileBranches(coverage));
			output.push(...folded.lines);
			branchTotals.set(record.path, folded.branches);
		} else {
			output.push(...record.lines);
		}
		record = null;
	}
	return { lcov: output.join("\n"), branchTotals };
}
