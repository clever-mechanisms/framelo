#!/usr/bin/env node
// Quality gates for Framelo. See scripts/quality/README.md.
//
//   node scripts/quality/check.mjs [all|metrics|coverage|dead|dup|layering] [--fresh-coverage|--no-coverage-run]
//
// `all` (default) refreshes coverage/lcov.info first when it is missing or older than the
// sources, then checks every gate. Writes quality-report.json and quality-report.md (both
// gitignored) and exits 1 when any gate fails.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MACOS_TOOLS } from "../tool-paths.mjs";
import { findUnusedClassMembers } from "./classMembers.mjs";
import { parseLcov, totalLineCoverage } from "./coverage.mjs";
import { findFiles, loadQualityConfig, newestMtime, REPO_ROOT } from "./files.mjs";
import {
	attachCoverage,
	coverageGate,
	deadCodeGate,
	duplicationGate,
	flattenKnip,
	layeringGate,
	metricGates,
} from "./gates.mjs";
import { checkLayering } from "./layering.mjs";
import { analyzeFiles } from "./metrics.mjs";
import { formatConsoleSummary, formatMarkdownReport } from "./report.mjs";
import { runCoverage, runJscpd, runKnip } from "./tools.mjs";

const COMMANDS = new Set(["all", "metrics", "coverage", "dead", "dup", "layering"]);
const FLAGS = new Set(["--fresh-coverage", "--no-coverage-run"]);

function parseArgs(argv) {
	const command = argv.find((arg) => !arg.startsWith("--")) ?? "all";
	const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
	const unknown = [...flags].filter((flag) => !FLAGS.has(flag));
	if (!COMMANDS.has(command) || unknown.length > 0) {
		throw new Error(`Usage: check.mjs [${[...COMMANDS].join("|")}] [${[...FLAGS].join("|")}]`);
	}
	return { command, flags };
}

function currentCommit(root) {
	try {
		return execFileSync(MACOS_TOOLS.git, ["rev-parse", "--short", "HEAD"], {
			cwd: root,
			encoding: "utf8",
		}).trim();
	} catch {
		return null;
	}
}

async function timed(timings, step, work) {
	const started = Date.now();
	try {
		return await work();
	} finally {
		timings[step] = Date.now() - started;
	}
}

function lcovIsStale(lcovPath, root) {
	if (!fs.existsSync(lcovPath)) return true;
	const sourcesChanged = newestMtime(["src", "electron", "shared"], root);
	const configChanged = fs.statSync(path.join(root, "vitest.config.ts")).mtimeMs;
	return fs.statSync(lcovPath).mtimeMs < Math.max(sourcesChanged, configChanged);
}

/** Runs the coverage suite when asked to, or (`all`/`coverage`) when lcov is missing or stale. */
async function ensureCoverage({ command, flags }, lcovPath, root, timings) {
	const stale = lcovIsStale(lcovPath, root);
	const mayRun = (command === "all" || command === "coverage") && !flags.has("--no-coverage-run");
	if (!mayRun || !(stale || flags.has("--fresh-coverage"))) {
		if (stale) console.warn("quality: coverage/lcov.info is missing or older than the sources");
		return null;
	}
	console.log(
		"quality: running `vitest run --coverage` (lcov missing or older than the sources)…",
	);
	const logPath = path.join(root, "quality-report.vitest.log");
	const testRun = await timed(timings, "coverage", () => runCoverage(root, logPath));
	console.log(`quality: tests ${testRun.tests ?? "(no summary)"}; exit ${testRun.exitCode}`);
	return testRun;
}

const STALE_COVERAGE_NOTE =
	"coverage/lcov.info is missing or older than the sources; run `npm run coverage:all` first";

/** Coverage and CRAP are only judged on an lcov that matches the sources. */
function coverageNoteFor(lcovPath, root) {
	return lcovIsStale(lcovPath, root) ? STALE_COVERAGE_NOTE : null;
}

function loadCrapAccepted(root) {
	const file = path.join(root, "scripts/quality/crap-accepted.json");
	return JSON.parse(fs.readFileSync(file, "utf8")).functions;
}

function readLcov(lcovPath, root) {
	return fs.existsSync(lcovPath) ? parseLcov(fs.readFileSync(lcovPath, "utf8"), root) : null;
}

function metricsStep(config, lcovFiles, coverageNote, root) {
	const files = findFiles(config.sources, root);
	const analysed = analyzeFiles(files, config.metrics, root);
	attachCoverage(analysed, lcovFiles, config.gates.crap);
	const gates = metricGates(analysed, config.gates, {
		coverageNote,
		crapAccepted: loadCrapAccepted(root),
	});
	const fileReport = analysed.map((entry) => ({
		file: entry.file,
		ncloc: entry.ncloc,
		functions: entry.functions.map(({ nestedRanges: _nested, ...fn }) => fn),
	}));
	return { files, gates, fileReport };
}

async function deadCodeStep(config, files, knipPromise, root, timings) {
	const classScope = files.filter((file) => /\.tsx?$/.test(file));
	const members = await timed(timings, "classMembers", () =>
		findUnusedClassMembers(classScope, root),
	);
	const knip = await knipPromise;
	return deadCodeGate(
		config.gates.deadCode,
		knip.report ? flattenKnip(knip.report) : null,
		members,
		knip.error,
	);
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	const { command } = options;
	const root = REPO_ROOT;
	const config = loadQualityConfig(root);
	const lcovPath = path.join(root, config.coverage.lcov);
	const timingsMs = {};
	const started = Date.now();
	const wants = (part) => command === "all" || command === part;

	const testRun = await ensureCoverage(options, lcovPath, root, timingsMs);
	// External tools run in the background while the in-process metrics are computed.
	const knipPromise = wants("dead") ? timed(timingsMs, "knip", () => runKnip(root)) : null;
	const jscpdPromise = wants("dup") ? timed(timingsMs, "jscpd", () => runJscpd(root)) : null;
	const lcovFiles = readLcov(lcovPath, root);
	const coverageNote = coverageNoteFor(lcovPath, root);

	const report = { generatedAt: new Date().toISOString(), commit: currentCommit(root), command };
	report.thresholds = config.gates;
	report.gates = [];
	let metrics = null;
	if (wants("metrics") || wants("dead")) {
		metrics = await timed(timingsMs, "metrics", () =>
			metricsStep(config, lcovFiles, coverageNote, root),
		);
	}
	if (wants("metrics")) report.gates.push(...metrics.gates);
	if (wants("coverage") || command === "all") {
		const total = lcovFiles ? totalLineCoverage(lcovFiles) : null;
		report.gates.push(coverageGate(config.gates.coverage, total, testRun, coverageNote));
		report.coverage = { total, testRun };
	}
	if (knipPromise)
		report.gates.push(await deadCodeStep(config, metrics.files, knipPromise, root, timingsMs));
	if (jscpdPromise) {
		const jscpd = await jscpdPromise;
		report.gates.push(duplicationGate(config.gates.duplication, jscpd.report, jscpd.error));
	}
	if (wants("layering")) {
		const violations = await timed(timingsMs, "layering", () =>
			checkLayering(config.gates.layering, root),
		);
		report.gates.push(layeringGate(config.gates.layering, violations));
	}
	if (wants("metrics")) report.files = metrics.fileReport;
	timingsMs.total = Date.now() - started;
	report.timingsMs = timingsMs;

	fs.writeFileSync(
		path.join(root, "quality-report.json"),
		`${JSON.stringify(report, null, "\t")}\n`,
	);
	fs.writeFileSync(path.join(root, "quality-report.md"), formatMarkdownReport(report));
	console.log(formatConsoleSummary(report));
	const failed = report.gates.some((gate) => gate.status === "fail" || gate.status === "error");
	process.exitCode = failed ? 1 : 0;
}

try {
	await main();
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 2;
}
