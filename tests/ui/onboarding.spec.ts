import { installDesktopBridge } from "./bridge";
import { expect, type Page, test } from "./test";

/** Onboarding is an app preference: it is reopened from Home > Preferences > General. */
async function openOnboardingFromSettings(page: Page) {
	await page.getByRole("button", { name: "Library", exact: true }).click();
	const home = page.getByRole("dialog", { name: "Projects dashboard" });
	await home.getByRole("button", { name: "Preferences", exact: true }).click();
	await home.getByRole("button", { name: "Show onboarding" }).click();
}

test("settings reopens the permissions onboarding", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Library", exact: true })).toBeVisible({
		timeout: 15000,
	});
	await openOnboardingFromSettings(page);
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	await expect(tour.getByRole("heading", { name: "Allow Framelo to record" })).toBeVisible();
	await expect(tour.getByText("Allowed", { exact: true })).toHaveCount(2);
	await expect(tour.getByRole("navigation", { name: "Onboarding pages" })).toHaveCount(0);
	await expect(tour.getByRole("textbox", { name: "Email" })).toHaveCount(0);
	const banner = tour.locator("[data-onboarding-artwork]");
	await expect(banner.locator('img[src$="onboarding/banner.png"]')).toBeVisible();
	await expect
		.poll(() =>
			banner
				.locator('img[src$="onboarding/banner.png"]')
				.evaluate((image: HTMLImageElement) => image.naturalWidth),
		)
		.toBeGreaterThan(0);
	await tour.getByRole("button", { name: "Start recording", exact: true }).click();
	await expect(tour).not.toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-hud-opened", "true");
});

async function useLocalAppSettings(page: Page) {
	await page.addInitScript(() => {
		window.electronAPI.getAppSetting = (key) => JSON.parse(localStorage.getItem(key) || "null");
		window.electronAPI.setAppSetting = (key, value) => {
			localStorage.setItem(key, JSON.stringify(value));
			return true;
		};
	});
}

test("first launch skips the welcome when permissions are already allowed", async ({ page }) => {
	await installDesktopBridge(page);
	await useLocalAppSettings(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Library", exact: true })).toBeVisible({
		timeout: 15000,
	});
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem("framelo.onboarding.v1.seen")))
		.toBe("true");
	await expect(page.getByRole("dialog", { name: "Recording permissions" })).toHaveCount(0);
});

test("closing the welcome keeps it closed on the next launch", async ({ page }) => {
	await installDesktopBridge(page);
	await useLocalAppSettings(page);
	await page.addInitScript(() => {
		window.electronAPI.getAccessibilityPermissionStatus = async () => ({
			success: true,
			trusted: false,
		});
	});
	await page.goto("/?windowType=editor");
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	await expect(tour.getByRole("heading", { name: "Allow Framelo to record" })).toBeVisible();
	await tour.getByRole("button", { name: "Close" }).click();
	await expect(tour).not.toBeVisible();
	await page.reload();
	await expect(page.getByRole("button", { name: "Library", exact: true })).toBeVisible({
		timeout: 15000,
	});
	await expect(tour).toHaveCount(0);
});

test("first launch shows permissions and persists completion", async ({ page }) => {
	await installDesktopBridge(page);
	await useLocalAppSettings(page);
	await page.addInitScript(() => {
		window.electronAPI.getAccessibilityPermissionStatus = async () => ({
			success: true,
			trusted: document.documentElement.dataset.accessibilityAllowed === "true",
		});
	});
	await page.goto("/?windowType=editor");
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	await expect(tour.getByRole("heading", { name: "Allow Framelo to record" })).toBeVisible();
	await page.evaluate(() => {
		document.documentElement.dataset.accessibilityAllowed = "true";
		window.dispatchEvent(new Event("focus"));
	});
	await expect(tour.locator("[data-permissions-confetti]")).toBeVisible();
	await tour.getByRole("button", { name: "Start recording", exact: true }).click();
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem("framelo.onboarding.v1.seen")))
		.toBe("true");
	await page.reload();
	await expect(page.getByRole("button", { name: "Library", exact: true })).toBeVisible({
		timeout: 15000,
	});
	await expect(tour).not.toBeVisible();
});

test("onboarding fits a compact window with reduced motion", async ({ page }) => {
	await installDesktopBridge(page);
	await page.setViewportSize({ width: 620, height: 740 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Library", exact: true })).toBeVisible({
		timeout: 15000,
	});
	await openOnboardingFromSettings(page);
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	await expect(
		tour.getByRole("button", { name: "Start recording", exact: true }),
	).toBeInViewport();
	await expect(
		tour.locator('[data-onboarding-artwork] img[src$="onboarding/banner.png"]'),
	).toBeInViewport();
	for (const size of [
		{ width: 720, height: 780 },
		{ width: 640, height: 650 },
		{ width: 390, height: 600 },
		{ width: 620, height: 740 },
	]) {
		await page.setViewportSize(size);
		await expect
			.poll(() =>
				tour
					.locator(".onboarding-permissions")
					.evaluate((element) => element.scrollHeight - element.clientHeight),
			)
			.toBeLessThanOrEqual(1);
	}
	await page.screenshot({ path: "test-results/onboarding-compact.png" });
});

test("short dark windows keep the banner and Start recording visible", async ({ page }) => {
	await installDesktopBridge(page);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/?windowType=editor");
	await openOnboardingFromSettings(page);
	await page.setViewportSize({ width: 390, height: 600 });
	await page.evaluate(() => document.documentElement.classList.add("dark"));
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	await expect(tour.getByRole("heading", { name: "Allow Framelo to record" })).toBeVisible();
	const start = tour.getByRole("button", { name: "Start recording", exact: true });
	await expect(start).toBeInViewport();
	await expect(
		tour.locator('[data-onboarding-artwork] img[src$="onboarding/banner.png"]'),
	).toBeInViewport();
	const body = tour.locator("[data-onboarding-body]");
	await expect
		.poll(() => body.evaluate((element) => element.scrollHeight - element.clientHeight))
		.toBeLessThanOrEqual(1);
	const bodyBounds = (await body.boundingBox())!;
	const startBounds = (await start.boundingBox())!;
	expect(bodyBounds.y + bodyBounds.height).toBeLessThanOrEqual(startBounds.y);
	await page.screenshot({ path: "test-results/onboarding-narrow-permissions.png" });
});

test("missing macOS permissions gate Start recording until access is allowed", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		let screen = false;
		let accessibility = false;
		Object.assign(window.electronAPI, {
			getScreenRecordingPermissionStatus: async () => ({
				success: true,
				status: screen ? "granted" : "denied",
			}),
			getAccessibilityPermissionStatus: async () => ({
				success: true,
				trusted: accessibility,
				prompted: false,
			}),
			openScreenRecordingPreferences: async () => {
				screen = true;
				document.documentElement.dataset.screenSettings = "true";
				return { success: true };
			},
			openAccessibilityPreferences: async () => {
				accessibility = true;
				document.documentElement.dataset.accessibilitySettings = "true";
				return { success: true };
			},
		});
	});
	await page.goto("/?windowType=editor");
	await openOnboardingFromSettings(page);
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	const start = tour.getByRole("button", { name: "Start recording", exact: true });
	await expect(tour.getByRole("heading", { name: "Allow Framelo to record" })).toBeVisible();
	await expect(start).toBeDisabled();
	await page.setViewportSize({ width: 390, height: 600 });
	await expect
		.poll(() =>
			tour
				.locator(".onboarding-permissions")
				.evaluate((element) => element.scrollHeight - element.clientHeight),
		)
		.toBeLessThanOrEqual(1);
	await expect(tour.locator("[data-permissions-confetti]")).toHaveCount(0);
	await expect(page.locator("html")).not.toHaveAttribute("data-screen-settings");
	await tour.getByRole("button", { name: "Allow Screen Recording", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-screen-settings", "true");
	await expect(start).toBeDisabled();
	await tour.getByRole("button", { name: "Allow Accessibility", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-accessibility-settings", "true");
	await expect(tour.getByText("Allowed", { exact: true })).toHaveCount(2);
	await expect(start).toBeEnabled();
	await expect(tour.locator("[data-permissions-confetti]")).toBeVisible();
	await expect(tour.locator("[data-permissions-confetti]")).toHaveCount(0, { timeout: 5000 });
	await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect(tour.locator("[data-permissions-confetti]")).toHaveCount(0);
	await page.screenshot({
		path: "test-results/onboarding-permissions.png",
		animations: "disabled",
	});
	await start.click();
	await expect(tour).not.toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-hud-opened", "true");
});

test("HUD routes missing permissions to onboarding without opening System Settings on launch", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		window.electronAPI.getScreenRecordingPermissionStatus = async () => ({
			success: true,
			status: "denied",
		});
		window.electronAPI.openScreenRecordingPreferences = async () => {
			document.documentElement.dataset.settingsOpened = "true";
			return { success: true };
		};
	});
	await page.goto("/?windowType=hud-overlay");
	await expect(page.locator("html")).toHaveAttribute("data-permissions-opened", "true");
	await expect(page.locator("html")).not.toHaveAttribute("data-settings-opened");
});

test("a permission request opens its page even after onboarding was already completed", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		window.electronAPI.getAppSetting = (key) =>
			key === "framelo.onboarding.v1.seen" ||
			key === "framelo.onboarding.permissionsRequested"
				? true
				: null;
		window.electronAPI.getScreenRecordingPermissionStatus = async () => ({
			success: true,
			status: "denied",
		});
	});
	await page.goto("/?windowType=editor");
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	await expect(tour.getByRole("heading", { name: "Allow Framelo to record" })).toBeVisible();
	await expect(tour.getByRole("button", { name: "Start recording", exact: true })).toBeVisible();
});
