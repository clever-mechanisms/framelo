#!/usr/bin/env node
// The local checks the pre-push hook runs (`.githooks/pre-push`, CONTRIBUTING.md).
//
//   node scripts/verify.mjs [--no-ui]
//
// Type checks, unit tests, Biome, the quality gates that don't need a coverage run, and a fast
// headless subset of the Chromium UI suite. Stops at the first failing step. `--no-ui` skips
// Playwright (CI has no browsers installed). Coverage and CRAP are checked by
// `npm run coverage:all && npm run quality`; they are skipped here when coverage/lcov.info is stale.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (relative) => path.join(ROOT, "node_modules", relative);

// One spec per main screen: editor, export sheet, dashboard, recorder bar, timeline, settings.
const UI_SPECS = [
	"tests/ui/editor.spec.ts",
	"tests/ui/export-sheet.spec.ts",
	"tests/ui/project-dashboard.spec.ts",
	"tests/ui/recorder-bar.spec.ts",
	"tests/ui/timeline-interactions.spec.ts",
	"tests/ui/preferences.spec.ts",
	"tests/ui/onboarding.spec.ts",
];

const TSC = bin("typescript/bin/tsc");

const STEPS = [
	["tsc (renderer)", [TSC, "--noEmit", "-p", "tsconfig.json"]],
	["tsc (electron)", [TSC, "--noEmit", "-p", "tsconfig.node.json"]],
	["tsc (e2e)", [TSC, "--noEmit", "-p", "tests/e2e/tsconfig.json"]],
	["vitest", [bin("vitest/vitest.mjs"), "run"]],
	["biome", [bin("@biomejs/biome/bin/biome"), "check", "."]],
	["i18n", [path.join(ROOT, "scripts/i18n-check.mjs")]],
	["quality", [path.join(ROOT, "scripts/quality/check.mjs"), "all", "--no-coverage-run"]],
	[
		"ui subset",
		[bin("@playwright/test/cli.js"), "test", ...UI_SPECS, "--reporter=dot"],
		{ ui: true },
	],
];

function run(label, args) {
	const started = Date.now();
	console.log(`\nverify: ${label}`);
	const result = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	if (result.status === 0) {
		console.log(`verify: ${label} passed (${seconds}s)`);
		return true;
	}
	console.error(`verify: ${label} FAILED (${seconds}s)`);
	return false;
}

const withUi = !process.argv.includes("--no-ui");
const steps = STEPS.filter(([, , options]) => withUi || !options?.ui);
const failed = steps.find(([label, args]) => !run(label, args));
if (failed) {
	process.exitCode = 1;
} else {
	console.log(`\nverify: all ${steps.length} steps passed`);
}
