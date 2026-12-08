// Merges the raw V8 coverage of the suites that ran (unit, ui, electron; see options.mjs) into one
// report mapped back to the TypeScript sources:
//   coverage/lcov.info            read by SonarQube (sonar.javascript.lcov.reportPaths)
//   coverage/merged/index.html    browsable report
//   coverage/merged/summary.json  totals and per-folder (src, electron, shared) numbers
// Files no suite loaded are included at 0%. A branch two builds mapped to slightly different
// ranges is counted once (foldBranches.mjs).
//
// Usage: node scripts/coverage/merge.mjs [--suites unit,ui,electron] [--out <dir>]
// With --out, coverage/lcov.info is left alone (e.g. to compare one suite against the merge).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { CoverageReport } from "monocart-coverage-reports";
import { foldLcovBranches } from "./foldBranches.mjs";
import {
	baseCoverageOptions,
	COVERAGE_DIR,
	isAppSourceFile,
	REPO_ROOT,
	SUITES,
	suiteRawDir,
} from "./options.mjs";

function readArg(name) {
	const index = process.argv.indexOf(name);
	return index === -1 ? undefined : process.argv[index + 1];
}

const requestedSuites = readArg("--suites")?.split(",") ?? SUITES;
const unknownSuites = requestedSuites.filter((suite) => !SUITES.includes(suite));
if (unknownSuites.length > 0) {
	console.error(`Unknown suite(s): ${unknownSuites.join(", ")}. Known: ${SUITES.join(", ")}`);
	process.exit(1);
}
const customOut = readArg("--out");
const outputDir = path.resolve(REPO_ROOT, customOut ?? path.join(COVERAGE_DIR, "merged"));

const suites = requestedSuites.filter((suite) => fs.existsSync(suiteRawDir(suite)));
for (const suite of requestedSuites.filter((name) => !suites.includes(name))) {
	console.warn(
		`[coverage] No raw ${suite} coverage at ${path.relative(REPO_ROOT, suiteRawDir(suite))}; skipping it.`,
	);
}
if (suites.length === 0) {
	console.error(
		"[coverage] Nothing to merge. Run the suites with coverage first (npm run coverage:all).",
	);
	process.exit(1);
}

const METRICS = ["lines", "branches", "functions", "statements"];

function emptyTotals() {
	return Object.fromEntries(METRICS.map((metric) => [metric, { covered: 0, total: 0 }]));
}

function percent({ covered, total }) {
	return total === 0 ? 100 : Math.round((covered / total) * 10000) / 100;
}

/**
 * Totals per top-level folder (src, electron, shared) and overall. `branchTotals` replaces MCR's
 * branch counts with the folded ones from lcov.info (see foldBranches.mjs).
 */
function summarize(files, branchTotals) {
	const groups = { all: emptyTotals() };
	for (const file of files) {
		const folder = file.sourcePath.split("/")[0];
		groups[folder] ??= emptyTotals();
		for (const metric of METRICS) {
			const summary =
				metric === "branches"
					? (branchTotals.get(file.sourcePath) ?? file.summary[metric])
					: file.summary[metric];
			if (!summary) continue;
			for (const target of [groups.all, groups[folder]]) {
				target[metric].covered += summary.covered;
				target[metric].total += summary.total;
			}
		}
	}
	return Object.fromEntries(
		Object.entries(groups).map(([group, totals]) => [
			group,
			Object.fromEntries(
				METRICS.map((metric) => [
					metric,
					{ ...totals[metric], pct: percent(totals[metric]) },
				]),
			),
		]),
	);
}

function printSummary(summary) {
	const rows = Object.entries(summary).map(([group, totals]) => ({
		folder: group,
		...Object.fromEntries(
			METRICS.map((metric) => [
				metric,
				`${totals[metric].pct.toFixed(2)}% (${totals[metric].covered}/${totals[metric].total})`,
			]),
		),
	}));
	console.log(`\nCoverage from: ${suites.join(" + ")}`);
	console.table(rows);
}

/** Untested files enter the report at 0%; compiling them lets MCR count their statements. */
async function compileUntestedFile(entry) {
	const loader = entry.url.endsWith(".tsx") ? "tsx" : "ts";
	const { code, map } = await transform(entry.source, {
		loader,
		format: "esm",
		jsx: "automatic",
		sourcemap: "external",
		// The map's source must resolve to the file itself, or the sourceFilter drops it.
		sourcefile: fileURLToPath(entry.url),
		target: "esnext",
	});
	entry.source = code;
	entry.sourceMap = JSON.parse(map);
}

/** Folds the duplicate branches in the lcov.info just written; returns branch totals per file. */
function foldBranchesInLcov() {
	const lcovPath = path.join(outputDir, "lcov.info");
	const jsonPath = path.join(outputDir, "coverage-final.json");
	const { lcov, branchTotals } = foldLcovBranches(
		fs.readFileSync(lcovPath, "utf8"),
		JSON.parse(fs.readFileSync(jsonPath, "utf8")),
	);
	fs.writeFileSync(lcovPath, lcov);
	fs.rmSync(jsonPath);
	return branchTotals;
}

const report = new CoverageReport({
	...baseCoverageOptions(),
	name: `Framelo coverage (${suites.join(" + ")})`,
	inputDir: suites.map(suiteRawDir),
	outputDir,
	all: {
		dir: ["src", "electron", "shared"].map((dir) => path.join(REPO_ROOT, dir)),
		filter: (filePath) => /\.tsx?$/.test(filePath) && isAppSourceFile(filePath),
		transformer: compileUntestedFile,
	},
	reports: [
		["v8"],
		["json", { file: "coverage-final.json" }],
		["lcovonly", { file: "lcov.info" }],
	],
	onEnd: (results) => {
		const summary = summarize(results.files, foldBranchesInLcov());
		fs.writeFileSync(
			path.join(outputDir, "summary.json"),
			`${JSON.stringify({ suites, ...summary }, null, "\t")}\n`,
		);
		printSummary(summary);
	},
});

await report.generate();

if (!customOut) {
	fs.copyFileSync(path.join(outputDir, "lcov.info"), path.join(COVERAGE_DIR, "lcov.info"));
	console.log(`Wrote ${path.relative(REPO_ROOT, path.join(COVERAGE_DIR, "lcov.info"))}`);
}
