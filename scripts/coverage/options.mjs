// Shared monocart-coverage-reports (MCR) settings for every coverage source: the vitest unit
// suite, the Chromium UI suite (tests/ui) and the real-Electron suite (tests/e2e). Each suite saves
// raw V8 data under coverage/suites/<suite>/raw; scripts/coverage/merge.mjs maps all of it back to
// the TypeScript sources and writes one coverage/lcov.info.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const COVERAGE_DIR = path.join(REPO_ROOT, "coverage");
export const SUITES = ["unit", "ui", "electron"];

/** Where a suite's MCR cache and raw data live. */
function suiteOutputDir(suite) {
	return path.join(COVERAGE_DIR, "suites", suite);
}

export function suiteRawDir(suite) {
	return path.join(suiteOutputDir(suite), "raw");
}

const APP_SOURCE = /^(src|electron|shared)\/.+\.[cm]?[jt]sx?$/;
const NOT_APP_SOURCE = /(\.(test|spec)\.[cm]?[jt]sx?|\.d\.ts)$/;

/** App code that counts toward coverage, by repo-relative path (not tests, types or dependencies). */
function isAppSource(sourcePath) {
	return (
		APP_SOURCE.test(sourcePath) &&
		!sourcePath.includes("node_modules/") &&
		!NOT_APP_SOURCE.test(sourcePath)
	);
}

/** isAppSource for an absolute file path. */
export function isAppSourceFile(filePath) {
	return isAppSource(path.relative(REPO_ROOT, filePath).replaceAll("\\", "/"));
}

/**
 * MCR `sourcePath`: one repo-relative path for each original source, whichever build it came
 * from, so coverage merges per file. MCR already resolves the map sources of vitest and of the e2e
 * bundles (`../../src/App.tsx`) to `src/App.tsx`; the Vite dev server's maps name a bare
 * `App.tsx`, which is resolved against its module's path (`127.0.0.1-5178/src/App.tsx`).
 * Generated files (no `distFile`) keep MCR's path, so they never stand in for their sources.
 */
function normalizeSourcePath(sourcePath, info) {
	if (!info?.distFile || isAppSource(sourcePath) || sourcePath.includes("node_modules/")) {
		return sourcePath;
	}
	const resolved = path.posix.join(path.posix.dirname(info.distFile), sourcePath);
	const match = resolved.match(/^[^/]+-\d+\/((?:src|electron|shared)\/.+)$/);
	return match ? match[1] : sourcePath;
}

const SCRIPT_PATH = /\.[cm]?[jt]sx?$/;

/**
 * V8 entries worth keeping: modules served by the Vite dev server, the e2e bundles (which carry
 * inline source maps) and vitest's transformed modules. Dependencies, Vite's client, CSS modules
 * and the tests' own harness pages are dropped.
 */
function isCoverageEntry(entry) {
	const url = String(entry.url ?? "");
	if (/node_modules|\/@vite\/|@react-refresh|\/\.vite\/|\/tests\//.test(url)) return false;
	if (/^https?:/.test(url)) {
		const { pathname, search } = new URL(url);
		// `?worker` imports are generated wrappers without a source map.
		if (search.includes("worker")) return false;
		return (
			(/^\/(src|electron|shared)\//.test(pathname) && SCRIPT_PATH.test(pathname)) ||
			/^\/assets\/.+\.js$/.test(pathname)
		);
	}
	if (url.startsWith("file:")) {
		const file = fileURLToPath(url).replaceAll("\\", "/");
		return (
			/\/dist-e2e\/dist-electron\/(main\.cjs|preload\.mjs)$/.test(file) ||
			/\/dist-e2e\/dist\/assets\/.+\.js$/.test(file) ||
			isAppSourceFile(file)
		);
	}
	return false;
}

/**
 * Options every MCR instance shares, so data from all suites resolves to the same files.
 * @returns {import("monocart-coverage-reports").CoverageReportOptions}
 */
export function baseCoverageOptions() {
	return {
		baseDir: REPO_ROOT,
		entryFilter: isCoverageEntry,
		sourceFilter: isAppSource,
		sourcePath: normalizeSourcePath,
		logging: "error",
	};
}

/**
 * MCR options for one suite's raw data (merged and reported by scripts/coverage/merge.mjs).
 * @returns {import("monocart-coverage-reports").CoverageReportOptions}
 */
export function suiteCoverageOptions(suite) {
	return {
		...baseCoverageOptions(),
		name: `Framelo ${suite} coverage`,
		outputDir: suiteOutputDir(suite),
		reports: [["raw", { outputDir: "raw" }], ["console-summary"]],
	};
}
