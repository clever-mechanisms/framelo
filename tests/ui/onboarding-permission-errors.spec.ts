import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, test } from "./test";

test("onboarding says what it couldn't check or open, and checks again", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		let accessibilityRequests = 0;
		Object.assign(window.electronAPI, {
			getScreenRecordingPermissionStatus: async () =>
				"permissionCheckFails" in window
					? { success: false }
					: { success: true, status: "denied" },
			getAccessibilityPermissionStatus: async () => ({ success: true, trusted: false }),
			requestAccessibilityPermission: async () =>
				++accessibilityRequests === 1
					? { success: false }
					: { success: true, trusted: false, prompted: true },
			openAccessibilityPreferences: async () => ({
				success: false,
				error: "System Settings is busy",
			}),
			openScreenRecordingPreferences: async () => ({ success: false }),
		});
	});
	await page.goto("/?windowType=editor");
	await page.getByRole("button", { name: "Library", exact: true }).click();
	const home = page.getByRole("dialog", { name: "Projects dashboard" });
	await home.getByRole("button", { name: "Preferences", exact: true }).click();
	// macOS can't report the permissions right now.
	await page.evaluate(() => Object.assign(window, { permissionCheckFails: true }));
	await home.getByRole("button", { name: "Show onboarding" }).click();
	const tour = page.getByRole("dialog", { name: "Recording permissions" });
	const alert = tour.getByRole("alert");
	await expect(alert).toHaveText("Could not check permissions. Try again.");
	await page.evaluate(() => Reflect.deleteProperty(window, "permissionCheckFails"));
	await tour.getByRole("button", { name: "Check again" }).click();
	await expect(alert).toHaveCount(0);

	const allowAccessibility = tour.getByRole("button", { name: "Allow Accessibility" });
	await allowAccessibility.click();
	await expect(alert).toHaveText("Could not request Accessibility access.");
	await allowAccessibility.click();
	await expect(alert).toHaveText("System Settings is busy");
	await tour.getByRole("button", { name: "Allow Screen Recording" }).click();
	await expect(alert).toHaveText("Could not open System Settings.");
	await expect(tour.getByRole("button", { name: "Start recording" })).toBeDisabled();
});
