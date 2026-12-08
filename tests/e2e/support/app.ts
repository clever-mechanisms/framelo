import fs from "node:fs/promises";
import path from "node:path";
import {
	type ElectronApplication,
	_electron as electron,
	type Page,
	type TestInfo,
} from "@playwright/test";
import {
	addNodeV8Coverage,
	COVERAGE_ENABLED,
	startPageCoverage,
	stopPageCoverage,
} from "../../support/coverage";
import { E2E_APP_ROOT, type FrameloProfile, REPO_ROOT } from "./profile";

/** A window's `windowType` query parameter (see src/App.tsx). */
export type WindowType =
	| "hud-overlay"
	| "editor"
	| "source-selector"
	| "countdown"
	| "update-toast"
	| "capture-picker"
	| "after-recording-card";

export type LaunchOptions = {
	/** Extra environment, e.g. FRAMELO_DEV_OPEN_RECORDING_INPUT to open the editor on a file. */
	env?: Record<string, string>;
	/** Extra command-line arguments, e.g. a project file to open. */
	args?: string[];
};

// Chromium throttles hidden and covered windows; a test window behind another app must still
// play video and run animation frames.
const CHROMIUM_ARGS = [
	"--mute-audio",
	"--disable-renderer-backgrounding",
	"--disable-backgrounding-occluded-windows",
	"--disable-background-timer-throttling",
];

/** The parent's environment without anything that would point the app elsewhere. */
function baseEnvironment(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (value === undefined) continue;
		if (key.startsWith("FRAMELO_") || key.startsWith("VITE_") || key.startsWith("ELECTRON_")) {
			continue;
		}
		if (key === "NODE_V8_COVERAGE" || key === "NODE_OPTIONS") continue;
		env[key] = value;
	}
	return env;
}

/**
 * The e2e build (its own app root, dist-e2e/; `npm run build:e2e`) running unpackaged on a
 * throwaway profile. FRAMELO_E2E=1 makes the app refuse capture devices, permission prompts,
 * global shortcuts and native capture helpers (electron/e2eGuard.ts).
 */
export class FrameloApp {
	private closed = false;
	private readonly prepared = new WeakMap<Page, Promise<void>>();

	private constructor(
		readonly electron: ElectronApplication,
		readonly profile: FrameloProfile,
		private readonly mainCoverageDir: string | null,
	) {}

	static async launch(profile: FrameloProfile, options: LaunchOptions = {}): Promise<FrameloApp> {
		const mainCoverageDir = COVERAGE_ENABLED
			? await fs.mkdtemp(path.join(profile.root, "v8-main-"))
			: null;
		const app = await electron.launch({
			args: [
				E2E_APP_ROOT,
				`--user-data-dir=${profile.userDataDir}`,
				...CHROMIUM_ARGS,
				...(options.args ?? []),
			],
			cwd: REPO_ROOT,
			env: {
				...baseEnvironment(),
				FRAMELO_DISABLE_AUTO_UPDATES: "1",
				...options.env,
				// Last, so no test can switch the safety guard off.
				FRAMELO_E2E: "1",
				...(mainCoverageDir ? { NODE_V8_COVERAGE: mainCoverageDir } : {}),
			},
			timeout: 60_000,
		});
		if (process.env.E2E_DEBUG === "1") {
			for (const stream of [app.process().stdout, app.process().stderr]) {
				stream?.on("data", (data) => process.stdout.write(`[app] ${data}`));
			}
		}
		const framelo = new FrameloApp(app, profile, mainCoverageDir);
		app.on("window", (page) => void framelo.prepare(page));
		for (const page of app.windows()) void framelo.prepare(page);
		return framelo;
	}

	/** Each window once: coverage on, then a reload if it came up without WebCodecs (see below). */
	private prepare(page: Page): Promise<void> {
		let ready = this.prepared.get(page);
		if (!ready) {
			// A window can close while it is being prepared (the app replaces it during startup);
			// that is not an error, and window() then waits for its successor.
			ready = prepareWindow(page).catch((error: unknown) => {
				if (!page.isClosed()) throw error;
			});
			this.prepared.set(page, ready);
		}
		return ready;
	}

	/** Waits for the window of a type (the newest one if there are several) to load. */
	async window(type: WindowType, { timeout = 30_000 } = {}): Promise<Page> {
		const deadline = Date.now() + timeout;
		while (Date.now() < deadline) {
			const page = this.electron
				.windows()
				.filter((candidate) => !candidate.isClosed() && windowTypeOf(candidate) === type)
				.at(-1);
			if (page) {
				await this.prepare(page);
				if (!page.isClosed()) return page;
				continue;
			}
			await this.electron
				.waitForEvent("window", { timeout: Math.min(1_000, deadline - Date.now()) })
				.catch(() => undefined);
		}
		const open = this.electron.windows().map((page) => page.url());
		throw new Error(`No ${type} window within ${timeout} ms. Open windows: ${open.join(", ")}`);
	}

	/**
	 * Answers the next native save dialogs with `filePath`, as if the user picked it; null
	 * dismisses them.
	 */
	async stubSaveDialog(filePath: string | null): Promise<void> {
		await this.electron.evaluate(({ dialog }, target) => {
			dialog.showSaveDialog = (async () => ({
				canceled: target === null,
				filePath: target ?? "",
			})) as never;
			dialog.showSaveDialogSync = (() => target ?? undefined) as never;
		}, filePath);
	}

	/** Answers the next native open dialogs with `filePaths`. */
	async stubOpenDialog(filePaths: string[]): Promise<void> {
		await this.electron.evaluate(({ dialog }, targets) => {
			dialog.showOpenDialog = (async () => ({
				canceled: false,
				filePaths: targets,
			})) as never;
			dialog.showOpenDialogSync = (() => targets) as never;
		}, filePaths);
	}

	/**
	 * Answers the next native message boxes with the button at `response`; `messageBoxTitles`
	 * lists the ones asked from then on.
	 */
	async stubMessageBox(response: number): Promise<void> {
		await this.electron.evaluate(({ dialog }, buttonIndex) => {
			const asked: string[] = [];
			(globalThis as { e2eMessageBoxTitles?: string[] }).e2eMessageBoxTitles = asked;
			dialog.showMessageBox = (async (...args: unknown[]) => {
				asked.push((args.at(-1) as { title?: string }).title ?? "");
				return { response: buttonIndex, checkboxChecked: false };
			}) as never;
			dialog.showMessageBoxSync = (() => buttonIndex) as never;
		}, response);
	}

	/** The titles of the message boxes asked since the last `stubMessageBox`. */
	messageBoxTitles(): Promise<string[]> {
		return this.electron.evaluate(
			() => (globalThis as { e2eMessageBoxTitles?: string[] }).e2eMessageBoxTitles ?? [],
		);
	}

	/** Clicks an item of the app's menu bar, e.g. File ▸ Save Project…. */
	async clickMenuItem(menu: string, item: string): Promise<void> {
		await this.electron.evaluate(
			({ Menu }, [menuLabel, itemLabel]) => {
				const entry = Menu.getApplicationMenu()
					?.items.find((candidate) => candidate.label === menuLabel)
					?.submenu?.items.find((candidate) => candidate.label === itemLabel);
				if (!entry) throw new Error(`No menu item ${menuLabel} ▸ ${itemLabel}`);
				entry.click();
			},
			[menu, item],
		);
	}

	/** Attaches a screenshot of every open window to the test report. */
	async attachScreenshots(testInfo: TestInfo): Promise<void> {
		for (const [index, page] of this.electron.windows().entries()) {
			const body = await page.screenshot().catch(() => null);
			if (body) {
				const name = `${windowTypeOf(page) ?? "window"}-${index}.png`;
				await testInfo.attach(name, { body, contentType: "image/png" });
			}
		}
	}

	/**
	 * Quits the app. Windows are destroyed first so an unsaved-changes prompt can't hold the quit;
	 * their renderer coverage is taken before that, the main process's after it exits.
	 */
	async close(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		for (const page of this.electron.windows()) await stopPageCoverage("electron", page);
		const child = this.electron.process();
		const exited = new Promise<void>((resolve) => {
			if (child.exitCode !== null || child.signalCode !== null) return resolve();
			child.once("exit", () => resolve());
			// Node holds the exit while Playwright's inspector is attached, so a quit never ends on
			// its own; once the app has quit this far, the process can go.
			child.stderr?.on("data", (data) => {
				if (String(data).includes("Waiting for the debugger to disconnect")) resolve();
			});
		});
		await this.electron
			.evaluate(({ app, BrowserWindow }, writeCoverage) => {
				for (const window of BrowserWindow.getAllWindows()) window.destroy();
				// NODE_V8_COVERAGE is only written at a clean exit, which the inspector prevents.
				if (writeCoverage) process.getBuiltinModule("node:v8").takeCoverage();
				setTimeout(() => app.quit(), 0);
			}, this.mainCoverageDir !== null)
			.catch(() => undefined);
		await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
		if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
		await this.electron.close().catch(() => undefined);
		if (this.mainCoverageDir) await addNodeV8Coverage("electron", this.mainCoverageDir);
	}
}

/**
 * Playwright attaches to each new window before its first document and enables the Runtime
 * domain there. In Electron 43 a window with `webSecurity: false` (the editor and the HUD) then
 * comes up without WebCodecs (`VideoEncoder` is undefined), so exports fail. A reload brings it
 * back; it also re-runs the startup code with coverage already on.
 */
async function prepareWindow(page: Page): Promise<void> {
	await startPageCoverage(page);
	await page.waitForLoadState("domcontentloaded");
	const hasWebCodecs = await page
		.evaluate(() => typeof VideoEncoder !== "undefined")
		.catch(() => true);
	if (!hasWebCodecs && !page.isClosed()) await page.reload({ waitUntil: "domcontentloaded" });
}

function windowTypeOf(page: Page): string | null {
	try {
		return new URL(page.url()).searchParams.get("windowType");
	} catch {
		return null;
	}
}
