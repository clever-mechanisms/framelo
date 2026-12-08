// Gate evaluation: turns raw measurements into pass/fail results with violation lists.
import { crapScore, functionLineCoverage } from "./coverage.mjs";
import { createMatcher } from "./files.mjs";

/** `{ max }` fails above max, `{ lessThan }` fails at or above it, `{ greaterThan }` at or below. */
export function violatesRule(value, rule) {
	if (rule.max !== undefined) return value > rule.max;
	if (rule.lessThan !== undefined) return value >= rule.lessThan;
	if (rule.greaterThan !== undefined) return value <= rule.greaterThan;
	throw new Error(`Gate rule needs max, lessThan or greaterThan: ${JSON.stringify(rule)}`);
}

function describeRule(rule) {
	if (rule.max !== undefined) return `≤ ${rule.max}`;
	if (rule.lessThan !== undefined) return `< ${rule.lessThan}`;
	return `> ${rule.greaterThan}`;
}

function byValueDescending(a, b) {
	return b.value - a.value || a.file.localeCompare(b.file) || a.line - b.line;
}

/** `error` when the gate could not be measured, otherwise `fail` or `pass`. */
function gateStatus({ error, failed }) {
	if (error) return "error";
	return failed ? "fail" : "pass";
}

function gateResult(name, title, rule, violations, extra = {}) {
	violations.sort(byValueDescending);
	return {
		name,
		title,
		threshold: describeRule(rule),
		status: violations.length > 0 ? "fail" : "pass",
		count: violations.length,
		violations,
		...extra,
	};
}

/** Adds `coverage` and `crap` to every function of the analysed files (null without lcov). */
export function attachCoverage(analysedFiles, lcovFiles, crapRule) {
	const isExcluded = createMatcher(crapRule.exclude ?? []);
	for (const entry of analysedFiles) {
		const record = lcovFiles?.get(entry.file);
		const measured = lcovFiles && !isExcluded(entry.file);
		for (const fn of entry.functions) {
			fn.coverage = measured ? functionLineCoverage(fn, record) : null;
			fn.crap = fn.coverage === null ? null : round(crapScore(fn.cyclomatic, fn.coverage));
		}
	}
}

function round(value) {
	return Math.round(value * 100) / 100;
}

function functionViolations(analysedFiles, select, rule) {
	const violations = [];
	for (const entry of analysedFiles) {
		for (const fn of entry.functions) {
			const value = select(fn);
			if (value === null || !violatesRule(value, rule)) continue;
			violations.push({ file: entry.file, line: fn.startLine, name: fn.name, value });
		}
	}
	return violations;
}

const acceptedKey = (entry) => `${entry.file}\0${entry.name}`;

/**
 * Splits CRAP violations into accepted ones (`crap-accepted.json`) and new ones. File + name
 * is not unique (`… › ipc.handle(…) callback`), so each entry accepts one violation: when more
 * violations share a key than there are entries for it, the extra ones are new. Entries no
 * violation used up are stale.
 */
function splitAcceptedCrap(violations, accepted) {
	const unused = new Map();
	for (const entry of accepted) {
		const key = acceptedKey(entry);
		unused.set(key, [...(unused.get(key) ?? []), entry]);
	}
	const fresh = [];
	for (const violation of violations) {
		const entries = unused.get(acceptedKey(violation));
		if (entries?.length) entries.pop();
		else fresh.push(violation);
	}
	const stale = accepted.filter((entry) => unused.get(acceptedKey(entry)).includes(entry));
	return { fresh, accepted: violations.length - fresh.length, stale };
}

function crapGate(analysedFiles, rule, { skipNote, accepted }) {
	const all = functionViolations(analysedFiles, (fn) => fn.crap, rule);
	if (skipNote) {
		return {
			...gateResult("crap", "CRAP score per function", rule, []),
			status: "skip",
			note: skipNote,
		};
	}
	const split = splitAcceptedCrap(all, accepted);
	const staleNames = split.stale.map((entry) => [entry.file, entry.name].join(" ")).join(", ");
	const staleNote =
		split.stale.length > 0
			? `; no longer above the limit, delete from crap-accepted.json: ${staleNames}`
			: "";
	return gateResult("crap", "CRAP score per function", rule, split.fresh, {
		accepted: split.accepted,
		stale: split.stale,
		note: `${split.accepted} accepted exceptions (scripts/quality/crap-accepted.json)${staleNote}`,
	});
}

/**
 * `coverageNote` (lcov missing or older than the sources) skips CRAP; `crapAccepted` lists the
 * functions allowed above the CRAP limit.
 */
export function metricGates(analysedFiles, gates, { coverageNote = null, crapAccepted = [] } = {}) {
	const results = [
		gateResult(
			"cyclomatic",
			"Cyclomatic complexity per function",
			gates.cyclomatic,
			functionViolations(analysedFiles, (fn) => fn.cyclomatic, gates.cyclomatic),
		),
		gateResult(
			"cognitive",
			"Cognitive complexity per function",
			gates.cognitive,
			functionViolations(analysedFiles, (fn) => fn.cognitive, gates.cognitive),
		),
		gateResult(
			"halstead",
			"Halstead difficulty per function",
			gates.halsteadDifficulty,
			functionViolations(
				analysedFiles,
				(fn) => fn.halstead.difficulty,
				gates.halsteadDifficulty,
			),
		),
		gateResult(
			"fileLoc",
			"Lines of code per file (NCLOC)",
			gates.fileNcloc,
			analysedFiles
				.filter((entry) => violatesRule(entry.ncloc, gates.fileNcloc))
				.map((entry) => ({
					file: entry.file,
					line: 1,
					name: "(file)",
					value: entry.ncloc,
				})),
		),
	];
	results.push(
		crapGate(analysedFiles, gates.crap, { skipNote: coverageNote, accepted: crapAccepted }),
	);
	return results;
}

export function coverageGate(rule, total, testRun, coverageNote = null) {
	if (coverageNote) {
		return {
			name: "coverage",
			title: "Line coverage (overall)",
			threshold: `${describeRule(rule)}%`,
			status: "skip",
			count: 0,
			value: total ? round(total.percent) : null,
			note: coverageNote,
			violations: [],
		};
	}
	const failedRun = testRun && testRun.exitCode !== 0;
	const value = total ? round(total.percent) : null;
	const status = gateStatus({
		error: value === null,
		failed: value !== null && (violatesRule(value, rule) || failedRun),
	});
	return {
		name: "coverage",
		title: "Line coverage (overall)",
		threshold: `${describeRule(rule)}%`,
		status,
		count: value === null ? 0 : 1,
		value,
		note: failedRun ? `test run exited ${testRun.exitCode}; see ${testRun.log}` : undefined,
		violations: [],
	};
}

const DEAD_CODE_TYPES = [
	["files", "Unused files"],
	["dependencies", "Unused dependencies"],
	["devDependencies", "Unused devDependencies"],
	["optionalPeerDependencies", "Unused optional peer dependencies"],
	["unlisted", "Unlisted dependencies"],
	["binaries", "Unlisted binaries"],
	["unresolved", "Unresolved imports"],
	["exports", "Unused exports"],
	["types", "Unused exported types"],
	["enumMembers", "Unused enum members"],
	["namespaceMembers", "Unused namespace members"],
	["duplicates", "Duplicate exports"],
	["catalog", "Unused catalog entries"],
];

function knipItemName(item) {
	if (Array.isArray(item)) return item.map((part) => part.name).join(" | ");
	return item.namespace ? `${item.namespace}.${item.name}` : item.name;
}

/** Flattens knip's JSON report into `{ type: [{ file, line, name }] }`. */
export function flattenKnip(knipReport) {
	const byType = Object.fromEntries(DEAD_CODE_TYPES.map(([type]) => [type, []]));
	for (const issue of knipReport?.issues ?? []) {
		for (const [type] of DEAD_CODE_TYPES) {
			for (const item of issue[type] ?? []) {
				const line = Array.isArray(item) ? item[0]?.line : item.line;
				byType[type].push({ file: issue.file, line: line ?? 1, name: knipItemName(item) });
			}
		}
	}
	return byType;
}

export function deadCodeGate(rule, knipByType, classMembers, error) {
	const categories = DEAD_CODE_TYPES.map(([type, title]) => ({
		type,
		title,
		items: knipByType?.[type] ?? [],
	}));
	categories.push({
		type: "classMembers",
		title: "Unused class members",
		items: (classMembers ?? []).map((member) => ({
			file: member.file,
			line: member.line,
			name: `${member.className}.${member.member}${member.kind === "write-only" ? " (written, never read)" : ""}`,
		})),
	});
	const count = categories.reduce((sum, category) => sum + category.items.length, 0);
	return {
		name: "deadCode",
		title: "Dead code (knip + class members)",
		threshold: describeRule(rule),
		status: gateStatus({ error, failed: violatesRule(count, rule) }),
		count,
		note: error,
		categories: categories.filter((category) => category.items.length > 0),
		violations: [],
	};
}

/** `violations` come from layering.mjs: one entry per import that crosses a forbidden boundary. */
export function layeringGate(rule, violations) {
	return gateResult("layering", "Layer imports (lib/shared → components)", rule, violations);
}

export function duplicationGate(rule, jscpd, error) {
	const clones = jscpd?.clones ?? [];
	const stats = jscpd?.statistics;
	return {
		name: "duplication",
		title: "Duplicated code (jscpd)",
		threshold: `${describeRule(rule)} clones`,
		status: gateStatus({ error, failed: violatesRule(clones.length, rule) }),
		count: clones.length,
		duplicatedLines: stats?.duplicatedLines ?? 0,
		totalLines: stats?.lines ?? 0,
		percentage: stats ? round(stats.percentage) : null,
		note: error,
		clones,
		violations: [],
	};
}
