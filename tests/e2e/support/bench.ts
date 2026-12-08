import fs from "node:fs/promises";
import { expect } from "@playwright/test";
import type { FrameloApp, LaunchOptions } from "./app";
import { exists } from "./profile";

/** What a bench launch exports: FRAMELO_SMOKE_EXPORT_* settings without the prefix. */
export type BenchExport = {
	/** Where the export goes; the report lands next to it as `<output>.report.json`. */
	output: string;
	/** A recording to open … */
	input?: string;
	/** … or a project file. */
	project?: string;
	/** Other bench settings, e.g. `{ USE_NATIVE: "1" }` or `{ BACKEND: "webcodecs" }`. */
	settings?: Record<string, string>;
};

function benchEnvironment({ output, input, project, settings = {} }: BenchExport) {
	const env: Record<string, string> = {
		FRAMELO_SMOKE_EXPORT: "1",
		FRAMELO_SMOKE_EXPORT_OUTPUT: output,
	};
	if (input) env.FRAMELO_SMOKE_EXPORT_INPUT = input;
	if (project) env.FRAMELO_SMOKE_EXPORT_PROJECT = project;
	for (const [name, value] of Object.entries(settings)) {
		env[`FRAMELO_SMOKE_EXPORT_${name}`] = value;
	}
	return env;
}

/**
 * Starts a benchmark launch (what the `tools/perf` bench runs: the app opens its input, exports it
 * with no one at the controls and writes `<output>.report.json`) and returns that report.
 *
 * A bench run closes its window (and so quits) once the report is written. This keeps it open
 * so the harness quits the app itself and still collects coverage: `window.close()` from a page
 * skips BrowserWindow's "close" event, so it is stubbed in each page as soon as its DOM exists,
 * long before the bench starts exporting (once the editor has loaded the video).
 */
export async function runBenchExport(
	launch: (options?: LaunchOptions) => Promise<FrameloApp>,
	bench: BenchExport,
): Promise<Record<string, unknown>> {
	const app = await launch({ env: benchEnvironment(bench) });
	await app.electron.evaluate(({ app: electronApp }) => {
		electronApp.on("web-contents-created", (_event, contents) => {
			contents.on("dom-ready", () => {
				// The script ends in `undefined`: its value (a function) could not be sent back.
				void contents.executeJavaScript("window.close = () => undefined; undefined;");
			});
		});
	});
	await app.window("editor");

	const reportPath = `${bench.output}.report.json`;
	await expect
		.poll(async () => (await readReport(reportPath)) !== null, { timeout: 60_000 })
		.toBe(true);
	const report = await readReport(reportPath);
	if (!report) throw new Error(`The bench report ${reportPath} went away`);
	return report;
}

/**
 * The window can come up without WebCodecs and is then reloaded (see `prepareWindow` in
 * app.ts). A bench run that already started in that first page fails with "VideoEncoder is not
 * defined" and the reloaded page exports again, overwriting its report, so that one is skipped.
 */
const MISSING_WEBCODECS = /\b(?:Video|Audio)(?:En|De)coder is not defined\b/;

async function readReport(reportPath: string): Promise<Record<string, unknown> | null> {
	if (!(await exists(reportPath))) return null;
	const report = JSON.parse(await fs.readFile(reportPath, "utf8")) as Record<string, unknown>;
	return MISSING_WEBCODECS.test(String(report.error ?? "")) ? null : report;
}
