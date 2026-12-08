/**
 * V8 coverage for the Playwright suites, collected only when E2E_COVERAGE=1.
 *
 * Each Playwright worker adds its pages' coverage to the suite's monocart cache
 * (coverage/suites/<suite>/.cache); the suite's global teardown turns the cache into raw data,
 * and scripts/coverage/merge.mjs merges every suite into coverage/lcov.info.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { CoverageReport } from "monocart-coverage-reports";
import { suiteCoverageOptions } from "../../scripts/coverage/options.mjs";

export type CoverageSuite = "ui" | "electron";

export const COVERAGE_ENABLED = process.env.E2E_COVERAGE === "1";

type V8Entry = { url: string; source?: string; functions?: unknown[] };

const reports = new Map<CoverageSuite, CoverageReport>();

function report(suite: CoverageSuite): CoverageReport {
	let instance = reports.get(suite);
	if (!instance) {
		instance = new CoverageReport(suiteCoverageOptions(suite));
		reports.set(suite, instance);
	}
	return instance;
}

/** Starts collecting a page's JS coverage; it keeps scripts across navigations and reloads. */
export async function startPageCoverage(page: Page): Promise<void> {
	if (!COVERAGE_ENABLED) return;
	await page.coverage.startJSCoverage({ resetOnNavigation: false });
}

/** Coverage of documents a page navigated away from, added with the page's own at the end. */
const earlierDocuments = new WeakMap<Page, V8Entry[][]>();

/** Stops a page's coverage and adds it to the suite. A closed page's coverage is lost. */
export async function stopPageCoverage(suite: CoverageSuite, page: Page): Promise<void> {
	if (!COVERAGE_ENABLED || page.isClosed()) return;
	const entries = await page.coverage.stopJSCoverage().catch(() => []);
	// One add per document: an add keeps a single entry per script URL.
	for (const documentEntries of [...(earlierDocuments.get(page) ?? []), entries]) {
		await addCoverage(suite, documentEntries);
	}
	earlierDocuments.delete(page);
}

/**
 * V8 reports only the scripts of the page's current document, so a reload or second `goto`
 * drops what the earlier document covered (`resetOnNavigation: false` doesn't keep it). This
 * makes `goto` and `reload` keep the coverage so far, for stopPageCoverage to add.
 */
export function keepCoverageAcrossNavigations(page: Page): void {
	if (!COVERAGE_ENABLED) return;
	for (const method of ["goto", "reload"] as const) {
		const navigate = page[method].bind(page) as (...args: unknown[]) => Promise<unknown>;
		Object.assign(page, {
			[method]: async (...args: unknown[]) => {
				const entries = await page.coverage.stopJSCoverage();
				if (entries.length > 0) {
					earlierDocuments.set(page, [...(earlierDocuments.get(page) ?? []), entries]);
				}
				await startPageCoverage(page);
				return navigate(...args);
			},
		});
	}
}

async function addCoverage(suite: CoverageSuite, entries: V8Entry[]): Promise<void> {
	if (!COVERAGE_ENABLED || entries.length === 0) return;
	await report(suite).add(entries);
}

/**
 * Adds the Electron main process's coverage, written to `dir` by NODE_V8_COVERAGE when the app
 * quit. Only the app's own bundles are kept; their inline source maps lead back to electron/**.
 */
export async function addNodeV8Coverage(suite: CoverageSuite, dir: string): Promise<void> {
	if (!COVERAGE_ENABLED) return;
	const names = await fs.readdir(dir).catch(() => [] as string[]);
	const sources = new Map<string, string>();
	for (const name of names.filter((file) => file.endsWith(".json"))) {
		const { result } = JSON.parse(await fs.readFile(path.join(dir, name), "utf8")) as {
			result: V8Entry[];
		};
		const entries: V8Entry[] = [];
		for (const entry of result) {
			if (!/\/dist-e2e\/dist-electron\/[^/]+\.c?js$/.test(entry.url)) continue;
			const file = fileURLToPath(entry.url);
			let source = sources.get(file);
			if (source === undefined) {
				source = await fs.readFile(file, "utf8");
				sources.set(file, source);
			}
			entries.push({ ...entry, source });
		}
		await addCoverage(suite, entries);
	}
}

/** Global setup: drops a previous run's half-collected cache. */
export function resetSuiteCoverage(suite: CoverageSuite): void {
	if (COVERAGE_ENABLED) report(suite).cleanCache();
}

/** Global teardown: turns the suite's cache into raw data for scripts/coverage/merge.mjs. */
export async function writeSuiteCoverage(suite: CoverageSuite): Promise<void> {
	if (!COVERAGE_ENABLED) return;
	if (!report(suite).hasCache()) {
		console.warn(`[coverage] No ${suite} coverage was collected.`);
		return;
	}
	await report(suite).generate();
}
