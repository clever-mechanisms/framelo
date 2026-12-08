import { defineConfig } from "@playwright/test";

// Real-user flows in the built Electron app (`npm run test:e2e` builds it with `npm run build:e2e`).
// Each test runs the app on a throwaway profile (tests/e2e/fixtures.ts). The windows are real
// macOS windows, so tests run one at a time; E2E_COVERAGE=1 also collects coverage.
export default defineConfig({
	testDir: "./tests/e2e",
	testMatch: "**/*.e2e.ts",
	globalSetup: "./tests/e2e/global.setup.ts",
	timeout: 120_000,
	expect: { timeout: 15_000 },
	use: { actionTimeout: 15_000 },
	workers: 1,
	fullyParallel: false,
	retries: 0,
	reporter: [["list"]],
	outputDir: "test-results/e2e",
});
