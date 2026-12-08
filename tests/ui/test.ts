/**
 * The Chromium UI suite's `test`: Playwright's own, plus renderer coverage of each test's page
 * when E2E_COVERAGE=1 (see tests/support/coverage.ts). Specs import `test` and `expect` from here.
 */
import { test as base } from "@playwright/test";
import {
	keepCoverageAcrossNavigations,
	startPageCoverage,
	stopPageCoverage,
} from "../support/coverage";

export * from "@playwright/test";

export const test = base.extend({
	page: async ({ page }, use) => {
		await startPageCoverage(page);
		keepCoverageAcrossNavigations(page);
		await use(page);
		await stopPageCoverage("ui", page);
	},
});
