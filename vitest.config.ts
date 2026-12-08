import path from "node:path";
import { type CoverageOptions, defineConfig } from "vitest/config";
import qualityConfig from "./quality.config.json";

const coverage: CoverageOptions = {
	provider: "v8",
	// lcov feeds SonarQube (sonar.javascript.lcov.reportPaths).
	reporter: ["text-summary", "lcov"],
	reportsDirectory: "coverage",
	include: ["src/**/*.{ts,tsx}", "electron/**/*.ts", "shared/**/*.ts"],
	exclude: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}", "**/*.d.ts"],
	// Target: more than 80% of lines (quality.config.json gates.coverage), measured on the merged
	// unit + e2e coverage (`npm run coverage:all`). FRAMELO_COVERAGE_GATE=1 makes a unit-only
	// `vitest --coverage` run fail below it.
	thresholds:
		process.env.FRAMELO_COVERAGE_GATE === "1"
			? { lines: qualityConfig.gates.coverage.greaterThan }
			: undefined,
};

// `npm run coverage:all` keeps raw V8 data through monocart instead, so scripts/coverage/merge.mjs
// can merge it with the e2e suites' coverage (one source-mapping pipeline for all three).
const mergedCoverage = {
	provider: "custom",
	customProviderModule: "vitest-monocart-coverage",
	coverageReportOptions: "scripts/coverage/unit.mcr.config.mjs",
	// Vitest empties its reports directory first; keep it away from the other suites' raw data.
	reportsDirectory: "coverage/suites/unit/vitest",
	// One failing test shouldn't throw away the run's coverage; the run still fails.
	reportOnFailure: true,
} as CoverageOptions;

export default defineConfig({
	css: { postcss: { plugins: [] } },
	test: {
		globals: true,
		environment: "node",
		include: [
			"src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}",
			"electron/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}",
			"scripts/quality/**/*.test.mjs",
			"scripts/coverage/**/*.test.mjs",
		],
		coverage: process.env.FRAMELO_MERGED_COVERAGE === "1" ? mergedCoverage : coverage,
	},
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "src"),
		},
	},
});
