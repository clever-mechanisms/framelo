// npm run coverage:all: every suite with coverage (unit, Chromium UI, built-Electron e2e), then
// one merged coverage/lcov.info. A failing suite doesn't stop the others or the merge (its
// coverage still counts), but the run exits non-zero and names it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { COVERAGE_DIR, REPO_ROOT } from "./options.mjs";

// npm by absolute path (the CLI npm itself set for this run, else the one bundled with this
// Node), so no PATH lookup decides what runs.
const NPM_CLI =
	process.env.npm_execpath ??
	path.join(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js");

const steps = [
	["unit", "coverage:unit"],
	["ui", "coverage:ui"],
	["electron", "coverage:e2e"],
	["merge", "coverage:merge"],
];

// Start clean, so a suite that dies before writing its data can't leave an old run's behind.
for (const dir of ["suites", "merged"]) {
	fs.rmSync(`${COVERAGE_DIR}/${dir}`, { recursive: true, force: true });
}

const results = [];
for (const [name, script] of steps) {
	const started = Date.now();
	const { status } = spawnSync(process.execPath, [NPM_CLI, "run", "-s", script], {
		cwd: REPO_ROOT,
		stdio: "inherit",
	});
	results.push({
		step: name,
		ok: status === 0,
		seconds: Math.round((Date.now() - started) / 1000),
	});
}

console.table(results);
const failed = results.filter((result) => !result.ok).map((result) => result.step);
if (failed.length > 0) {
	console.error(`coverage:all: ${failed.join(", ")} failed (coverage was still merged).`);
	process.exit(1);
}
