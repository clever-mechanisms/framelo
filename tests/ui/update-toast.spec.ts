import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

// The update window follows main's updater: each state change is pushed to it.
async function openUpdateToast(page: Page, first: Record<string, unknown>) {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(
		page,
		(first: Record<string, unknown>) => {
			const calls: string[] = [];
			const record = (call: string) => {
				calls.push(call);
				document.documentElement.dataset.updaterCalls = calls.join(",");
				return { success: true };
			};
			Object.assign(window.electronAPI, {
				getCurrentUpdateToastPayload: async () => first,
				onUpdateToastStateChanged: (callback: (payload: unknown) => void) => {
					Object.assign(window, { __pushUpdate: callback });
					return () => undefined;
				},
				downloadAvailableUpdate: async () => record("download"),
				installDownloadedUpdate: async () => record("install"),
				checkForAppUpdates: async () => record("check"),
				deferDownloadedUpdate: async (delayMs: number) => record(`defer:${delayMs}`),
				dismissUpdateToast: async () => record("dismiss"),
			});
		},
		first,
	);
	await page.goto("/?windowType=update-toast");
	return page.getByLabel("Framelo update");
}

function pushUpdate(page: Page, payload: Record<string, unknown>) {
	return page.evaluate(
		(payload) =>
			(window as unknown as { __pushUpdate: (payload: object) => void }).__pushUpdate(
				payload,
			),
		payload,
	);
}

const calls = (page: Page) => page.locator("html");
const base = { version: "v1.5.0", detail: "Faster exports.", delayMs: 3_600_000 };

test("an update downloads with progress, then restarts or waits until later", async ({ page }) => {
	const toast = await openUpdateToast(page, { ...base, phase: "available" });
	await expect(toast.getByRole("heading", { name: "Update available" })).toBeVisible();
	await expect(toast.getByText("v1.5.0", { exact: true })).toBeVisible();
	await expect(toast.getByText("Faster exports.")).toBeVisible();
	await toast.getByRole("button", { name: "Update now" }).click();
	await expect(calls(page)).toHaveAttribute("data-updater-calls", "download");

	await pushUpdate(page, {
		...base,
		phase: "downloading",
		progressPercent: 42.4,
		transferredBytes: 50 * 1024 * 1024,
		totalBytes: 2 * 1024 * 1024 * 1024,
		bytesPerSecond: 150 * 1024 * 1024,
	});
	await expect(toast.getByRole("heading", { name: "Downloading your update" })).toBeVisible();
	await expect(toast.getByRole("progressbar", { name: "Downloading update" })).toHaveAttribute(
		"aria-valuenow",
		"42",
	);
	await expect(toast.getByText("50.0 MB of 2.0 GB · 150 MB/s")).toBeVisible();
	await expect(toast.getByRole("button")).toHaveCount(0);
	await pushUpdate(page, {
		...base,
		phase: "downloading",
		progressPercent: 140,
		transferredBytes: 0,
	});
	await expect(toast.getByText("100%", { exact: true })).toBeVisible();

	await pushUpdate(page, { ...base, phase: "ready" });
	await expect(toast.getByRole("heading", { name: "Ready to restart" })).toBeVisible();
	await toast.getByRole("button", { name: "Not now" }).click();
	await expect(calls(page)).toHaveAttribute("data-updater-calls", "download,defer:3600000");
	await toast.getByRole("button", { name: "Restart to update" }).click();
	await expect(calls(page)).toHaveAttribute("data-updater-calls", /,install$/);
});

test("experimental updates explain themselves, and failed checks offer to try again", async ({
	page,
}) => {
	const toast = await openUpdateToast(page, {
		...base,
		phase: "available",
		isExperimental: true,
		isPreview: true,
	});
	await expect(
		toast.getByRole("heading", { name: "Experimental update available" }),
	).toBeVisible();
	await expect(toast.getByText("Experimental", { exact: true })).toBeVisible();
	await expect(toast.getByText("Preview", { exact: true })).toBeVisible();
	await expect(toast.getByText(/opted into experimental updates/)).toBeVisible();
	// A preview of the toast only closes it; nothing was downloaded to defer.
	await toast.getByRole("button", { name: "Not now" }).click();
	await expect(calls(page)).toHaveAttribute("data-updater-calls", "dismiss");

	await pushUpdate(page, { ...base, phase: "error", primaryAction: "retry-check" });
	await expect(toast.getByRole("heading", { name: "Couldn't check for updates" })).toBeVisible();
	await toast.getByRole("button", { name: "Try again" }).click();
	await expect(calls(page)).toHaveAttribute("data-updater-calls", "dismiss,check");

	await pushUpdate(page, { ...base, phase: "error", detail: "The download was interrupted." });
	await expect(
		toast.getByRole("heading", { name: "Couldn't download the update" }),
	).toBeVisible();
	await toast.getByRole("button", { name: "Update now" }).click();
	await expect(calls(page)).toHaveAttribute("data-updater-calls", "dismiss,check,download");
});
