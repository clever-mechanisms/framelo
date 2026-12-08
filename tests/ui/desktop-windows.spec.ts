import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, test } from "./test";

test("countdown can be cancelled from its HeroUI button", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=countdown");
	await expect(page.getByText("3", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-countdown-cancelled", "true");
});

for (const outcome of ["picked", "failed"] as const) {
	test(`the source-selector window opens the picker and closes once it is ${outcome}`, async ({
		page,
	}) => {
		await installDesktopBridge(page);
		await installDesktopBridgeOverrides(
			page,
			(outcome) => {
				const html = () => document.documentElement.dataset;
				window.electronAPI.pickCaptureTarget = async () => {
					html().picker = "opened";
					if (outcome === "failed") throw new Error("Picker crashed");
					return { success: true, source: { id: "screen:1:0", name: "Screen 1" } };
				};
				// Main created the window; here only its request to close is observable.
				window.close = () => {
					html().picker += ",closed";
				};
			},
			outcome,
		);
		await page.goto("/?windowType=source-selector");
		await expect(page.locator("html")).toHaveAttribute("data-picker", "opened,closed");
	});
}

test("a window without a known type shows the Framelo splash", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=unknown");
	await expect(page.getByRole("heading", { name: "Framelo", exact: true })).toBeVisible();
	await expect(page.getByText("Screen recording and editing")).toBeVisible();
	await expect(page).toHaveTitle("Framelo");
});

test("update window fits the desktop toast and can be dismissed", async ({ page }) => {
	await page.setViewportSize({ width: 480, height: 220 });
	await installDesktopBridge(page);
	await page.goto("/?windowType=update-toast");
	await expect(
		page.getByRole("heading", { name: "Update available", exact: true }),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Update now", exact: true })).toBeInViewport();
	await page.screenshot({ path: "test-results/update-light.png", animations: "disabled" });
	await page.getByRole("button", { name: "Not now", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-update-dismissed", "true");
});

test("editor inspector and playback controls fit a smaller desktop", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("slider", { name: "Blur", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Export", exact: true })).toBeInViewport();
	await expect(page.getByRole("button", { name: "Play", exact: true })).toBeInViewport();
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	const cameraMotion = page.getByRole("grid", { name: "Zoom motion", exact: true });
	await expect(cameraMotion).toBeVisible();
	await cameraMotion.getByRole("row", { name: "Smooth", exact: true }).click();
	await expect(cameraMotion.getByRole("row", { name: "Smooth", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
		.toBe(true);
	await page.screenshot({ path: "test-results/editor-compact.png", animations: "disabled" });
});
