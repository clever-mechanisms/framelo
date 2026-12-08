import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

type Unfinished = { videoPath: string; startedAt: number; bytes: number; recoverable: boolean };
type Setup = { recordings: Unfinished[]; recoverFails?: boolean; discardFails?: boolean };

/** The recorder bar after a crash left `recordings` unfinished; main's answers are logged. */
async function openBarAfterCrash(page: Page, setup: Setup) {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(
		page,
		({ recordings, recoverFails, discardFails }: Setup) => {
			const log = (entry: string) => {
				const html = document.documentElement.dataset;
				html.crashLog = html.crashLog ? `${html.crashLog},${entry}` : entry;
			};
			Object.assign(window.electronAPI, {
				listUnfinishedRecordings: async () => ({ success: true, recordings }),
				recoverUnfinishedRecording: async (path: string) => {
					log(`recover:${path}`);
					return recoverFails
						? { success: false, error: "The file is damaged" }
						: { success: true, path: path.replace(".partial", "") };
				},
				discardUnfinishedRecording: async (path: string) => {
					log(`discard:${path}`);
					if (discardFails) throw new Error("Trash unavailable");
					return { success: true };
				},
				setCurrentVideoPath: async (path: string) => log(`video:${path}`),
				switchToEditor: async () => log("editor"),
			});
		},
		setup,
	);
	await page.goto("/?windowType=hud-overlay");
}

const crashLog = (page: Page) => page.locator("html");

test("a recording a crash cut short can be recovered into the editor", async ({ page }) => {
	await openBarAfterCrash(page, {
		recordings: [
			{
				videoPath: "/recordings/take.partial.mp4",
				startedAt: Date.UTC(2026, 9, 1, 9, 30),
				bytes: 150 * 1024 * 1024,
				recoverable: true,
			},
		],
	});
	await expect(page.getByText("A recording didn't finish saving")).toBeVisible();
	await expect(page.getByText(/^Recorded .+ · 150 MB\. Recover it/)).toBeVisible();
	await page.getByRole("button", { name: "Recover" }).click();
	await expect(crashLog(page)).toHaveAttribute(
		"data-crash-log",
		"recover:/recordings/take.partial.mp4,video:/recordings/take.mp4,editor",
	);
	await expect(page.getByText("A recording didn't finish saving")).toHaveCount(0);
});

test("a recovery that fails says why", async ({ page }) => {
	await openBarAfterCrash(page, {
		recordings: [
			{
				videoPath: "/recordings/a.partial.mp4",
				startedAt: 0,
				bytes: 2 * 1024 ** 3,
				recoverable: true,
			},
		],
		recoverFails: true,
		discardFails: true,
	});
	await expect(page.getByText(/· 2\.0 GB\. Recover it/)).toBeVisible();
	await page.getByRole("button", { name: "Recover" }).click();
	await expect(page.getByText("Couldn't recover the recording")).toBeVisible();
	await expect(page.getByText("The file is damaged")).toBeVisible();
});

test("a recording with nothing saved can only be discarded", async ({ page }) => {
	await openBarAfterCrash(page, {
		recordings: [
			{
				videoPath: "/recordings/empty.partial.mp4",
				startedAt: 0,
				bytes: 0,
				recoverable: false,
			},
		],
		discardFails: true,
	});
	await expect(page.getByText("It stopped before any of it was saved.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Recover" })).toHaveCount(0);
	await page.getByRole("button", { name: "Discard" }).click();
	await expect(page.getByText("Couldn't discard the recording")).toBeVisible();
	await expect(page.getByText("Trash unavailable", { exact: true })).toBeVisible();
	await expect(crashLog(page)).toHaveAttribute(
		"data-crash-log",
		"discard:/recordings/empty.partial.mp4",
	);
});
