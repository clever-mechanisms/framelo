import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

const dashboard = (page: Page) => page.getByRole("dialog", { name: "Projects dashboard" });
const sections = (page: Page) =>
	dashboard(page).getByRole("navigation", { name: "Preferences sections" });

async function openEditor(page: Page) {
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Project menu" })).toBeVisible({
		timeout: 15000,
	});
}

test("the editor opens Preferences from the project menu, ⌘, and the app menu", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.onMenuOpenPreferences = (callback: () => void) => {
			window.addEventListener("test-menu-preferences", callback);
			return () => window.removeEventListener("test-menu-preferences", callback);
		};
	});
	await openEditor(page);

	await page.getByRole("button", { name: "Project menu" }).click();
	await page.getByRole("menuitem", { name: /^Preferences…/ }).click();
	await expect(dashboard(page).getByRole("region", { name: "Preferences" })).toBeVisible();
	await expect(dashboard(page).getByRole("region", { name: "General" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dashboard(page)).not.toBeVisible();

	await page.keyboard.press("Meta+Comma");
	await expect(dashboard(page).getByRole("region", { name: "Preferences" })).toBeVisible();
	// Already open on the Library: ⌘, switches to Preferences instead of closing the dashboard.
	await dashboard(page).getByRole("button", { name: "Library", exact: true }).click();
	await expect(dashboard(page).getByRole("textbox", { name: "Search projects" })).toBeVisible();
	await page.keyboard.press("Meta+Comma");
	await expect(dashboard(page).getByRole("region", { name: "Preferences" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dashboard(page)).not.toBeVisible();

	// Opening the Library the usual way still lands on the projects, not on Preferences.
	await page.getByRole("button", { name: "Library", exact: true }).click();
	await expect(dashboard(page).getByRole("textbox", { name: "Search projects" })).toBeVisible();
	await page.keyboard.press("Escape");

	await page.evaluate(() => window.dispatchEvent(new Event("test-menu-preferences")));
	await expect(dashboard(page).getByRole("region", { name: "Preferences" })).toBeVisible();
});

test("another window can ask the editor to show Preferences", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => localStorage.setItem("framelo.open-preferences", "1"));
	await openEditor(page);
	await expect(dashboard(page).getByRole("region", { name: "Preferences" })).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem("framelo.open-preferences"))).toBeNull();
});

test("recording preferences save the folder, countdown, recorder bar and camera preview", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.setCountdownDelay = async (delay: number) => {
			document.documentElement.dataset.countdownDelay = String(delay);
			return { success: true };
		};
		window.electronAPI.setAppSetting = (key: string, value: unknown) => {
			document.documentElement.dataset.lastAppSetting = `${key}=${String(value)}`;
			return true;
		};
	});
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	await sections(page).getByRole("button", { name: "Recording", exact: true }).click();
	const home = dashboard(page);

	await expect(home.getByText("/recordings", { exact: true })).toBeVisible();
	await home.getByRole("button", { name: "Show in Finder", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-recordings-folder-opened", "true");
	await home.getByRole("button", { name: "Change…", exact: true }).click();
	await expect(home.getByText("/new-recordings", { exact: true })).toBeVisible();

	const countdown = home.getByRole("grid", { name: "Countdown before recording" });
	await expect(countdown.getByRole("row", { name: "3s", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await countdown.getByRole("row", { name: "10s", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-countdown-delay", "10");
	expect(
		await page.evaluate(
			() =>
				JSON.parse(localStorage.getItem("framelo.recording.countdown-delay") ?? "{}").value,
		),
	).toBe(10);

	const hideBar = home.getByRole("switch", { name: "Hide the recorder bar from recordings" });
	await hideBar.press("Space");
	await expect(page.locator("html")).toHaveAttribute("data-hide-hud", "true");

	const floating = home.getByRole("switch", {
		name: "Show a floating camera preview while recording",
	});
	await expect(floating).toBeChecked();
	await floating.press("Space");
	await expect(floating).not.toBeChecked();
	await expect(page.locator("html")).toHaveAttribute(
		"data-last-app-setting",
		"framelo.recording.floating-camera-preview=false",
	);
});

test("recording preferences save the frame rate and quality for new recordings", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		const saved: Record<string, unknown> = {};
		window.electronAPI.getAppSetting = (key: string) =>
			key === "framelo.onboarding.v1.seen" ? true : (saved[key] ?? null);
		window.electronAPI.setAppSetting = (key: string, value: unknown) => {
			saved[key] = value;
			document.documentElement.dataset.lastAppSetting = `${key}=${String(value)}`;
			return true;
		};
		window.electronAPI.getMaxDisplayRefreshRate = async () => 60;
	});
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	await sections(page).getByRole("button", { name: "Recording", exact: true }).click();
	const home = dashboard(page);

	const frameRate = home.getByRole("grid", { name: "Frame rate" });
	await expect(frameRate.getByRole("row", { name: "60 fps", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// No display refreshes at 120 Hz, so 120 fps isn't offered.
	await expect(frameRate.getByRole("row")).toHaveCount(2);
	await frameRate.getByRole("row", { name: "30 fps", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-last-app-setting",
		"framelo.recording.max-fps=30",
	);

	const quality = home.getByRole("grid", { name: "Quality" });
	await expect(quality.getByRole("row", { name: "Balanced", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(
		home.getByText("Sharp text at a practical file size.", { exact: false }),
	).toBeVisible();
	await quality.getByRole("row", { name: "High detail", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-last-app-setting",
		"framelo.recording.quality=high",
	);
	await expect(
		home.getByText("Keeps the most detail for close zooms.", { exact: false }),
	).toBeVisible();
});

test("recording preferences offer 120 fps when a display refreshes at 120 Hz", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getMaxDisplayRefreshRate = async () => 120;
	});
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	await sections(page).getByRole("button", { name: "Recording", exact: true }).click();
	const frameRate = dashboard(page).getByRole("grid", { name: "Frame rate" });
	await expect(frameRate.getByRole("row", { name: "120 fps", exact: true })).toBeVisible();
	await expect(frameRate.getByRole("row")).toHaveCount(3);
});

test("permissions list every access Framelo uses and request what is missing", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		let camera = "not-determined";
		window.electronAPI.getMediaAccessStatus = async (kind: string) => ({
			success: true,
			status: kind === "camera" ? camera : "granted",
		});
		window.electronAPI.requestMediaAccess = async (kind: string) => {
			document.documentElement.dataset.requestedMedia = kind;
			camera = "granted";
			return { success: true, granted: true };
		};
	});
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	await sections(page).getByRole("button", { name: "Permissions", exact: true }).click();
	const region = dashboard(page).getByRole("region", { name: "Permissions" });
	for (const name of ["Screen recording", "Accessibility (cursor)", "Microphone", "Camera"])
		await expect(region.getByText(name, { exact: true })).toBeVisible();
	await expect(region.getByText("Allowed", { exact: true })).toHaveCount(3);
	await region.getByRole("button", { name: "Allow Camera", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-requested-media", "camera");
	await expect(region.getByText("Allowed", { exact: true })).toHaveCount(4);
	await region.getByRole("button", { name: "Open permission setup…" }).click();
	await expect(page.getByRole("dialog", { name: "Recording permissions" })).toBeVisible();
});

test("permissions report what System Settings couldn't open or check", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		let accessibilityAttempts = 0;
		let checkFails = false;
		Object.assign(window.electronAPI, {
			getScreenRecordingPermissionStatus: async () =>
				checkFails ? { success: false } : { success: true, status: "denied" },
			getAccessibilityPermissionStatus: async () => ({
				success: true,
				trusted: accessibilityAttempts > 1,
			}),
			// Older bridges can't read camera and microphone access; macOS asks on first use.
			getMediaAccessStatus: undefined,
			openScreenRecordingPreferences: async () => {
				checkFails = true;
				return { success: false };
			},
			requestAccessibilityPermission: async () => {
				accessibilityAttempts += 1;
				if (accessibilityAttempts === 1) return { success: false, error: "Prompt refused" };
				return { success: true, trusted: accessibilityAttempts > 2 };
			},
			openAccessibilityPreferences: async () => ({
				success: false,
				error: "System Settings is busy",
			}),
		});
	});
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	await sections(page).getByRole("button", { name: "Permissions", exact: true }).click();
	const region = dashboard(page).getByRole("region", { name: "Permissions" });
	const alert = region.getByRole("alert");
	await expect(region.getByRole("button", { name: /^Allow / })).toHaveCount(2);

	const allowAccessibility = region.getByRole("button", { name: "Allow Accessibility (cursor)" });
	await allowAccessibility.click();
	await expect(alert).toHaveText("Prompt refused");
	// Not trusted yet: Framelo opens its System Settings pane, which fails here.
	await allowAccessibility.click();
	await expect(alert).toHaveText("System Settings is busy");
	// Trusted at the prompt: nothing to open, and the row turns allowed.
	await allowAccessibility.click();
	await expect(alert).toHaveCount(0);
	await expect(allowAccessibility).toHaveCount(0);

	await region.getByRole("button", { name: "Allow Screen recording" }).click();
	await expect(alert).toHaveText("Could not open System Settings.");
	await region.getByRole("button", { name: "Check again" }).click();
	await expect(alert).toHaveText("Could not check permissions. Please try again.");
});

test("keyboard shortcuts, updates and about are reachable from Preferences", async ({ page }) => {
	await installDesktopBridge(page);
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	const home = dashboard(page);
	await sections(page).getByRole("button", { name: "Keyboard shortcuts", exact: true }).click();
	await expect(home.getByText("Open preferences", { exact: true })).toBeVisible();
	await expect(home.getByText("⌘,", { exact: true })).toBeVisible();
	// One "Delete selected" row lists both of its keys.
	const deleteRow = home.getByText("Delete selected", { exact: true }).locator("..");
	await expect(deleteRow).toContainText("⌘D");
	await expect(deleteRow).toContainText("Del / ⌫");
	await expect(home.getByText(/^Delete selected \(/)).toHaveCount(0);
	await expect(
		home.getByText("Cycle annotations backward", { exact: true }).locator(".."),
	).toContainText("⇧ Tab");
	await home.getByRole("button", { name: "Customize…", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts", exact: true });
	await expect(dialog).toBeVisible();
	// The dialog names the fixed keys exactly like the page behind it.
	const fixedKeys = (label: string) => dialog.getByText(label, { exact: true }).locator("..");
	await expect(fixedKeys("Zoom timeline")).toContainText("⌘ Scroll");
	await expect(fixedKeys("Pan timeline")).toContainText("⇧ Scroll");
	await expect(fixedKeys("Cycle annotations backward")).toContainText("⇧ Tab");
	await expect(fixedKeys("Drag without snapping")).toContainText("⌘ Drag");
	await expect(fixedKeys("Open preferences")).toContainText("⌘,");
	await expect(dialog.getByText(/\(alt\)/)).toHaveCount(0);
	await page.keyboard.press("Escape");
	await sections(page).getByRole("button", { name: "Updates", exact: true }).click();
	await expect(home.getByRole("switch", { name: "Experimental updates" })).toBeVisible();
	await sections(page).getByRole("button", { name: "About Framelo", exact: true }).click();
	await expect(home.getByText("Version 0.1.0", { exact: true })).toBeVisible();
	await expect(home.getByText(/a fork of Recordly/)).toBeVisible();
	await sections(page).getByRole("button", { name: "Developer", exact: true }).click();
	await expect(home.getByText("Preview update UI", { exact: true })).toBeVisible();
});

test("the shortcuts page names Space, Del and Scroll in the app's language", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		localStorage.setItem("framelo.locale", "de");
	});
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Projektmenü" })).toBeVisible({
		timeout: 15000,
	});
	await page.keyboard.press("Meta+Comma");
	await page.getByRole("button", { name: "Tastaturkurzbefehle", exact: true }).click();
	const row = (label: string) => page.getByText(label, { exact: true }).first().locator("..");
	await expect(row("Wiedergabe / Pause")).toContainText("Leertaste");
	await expect(row("Ausgewählte löschen")).toContainText("Entf / ⌫");
	await expect(row("Zeitleiste verschieben")).toContainText("⇧ Scrollen");
	await page.getByRole("button", { name: "Anpassen…", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Tastaturkürzel", exact: true });
	const playPause = dialog.getByRole("button", { name: /Wiedergabe \/ Pause/ });
	await expect(playPause).toHaveText("Leertaste");
	await expect(playPause).toHaveAccessibleName(/aktuell Leertaste$/);
	await expect(dialog.getByText("Space", { exact: true })).toHaveCount(0);
});

test("recording shortcuts from any app show macOS keys like the editor's and flag a taken one", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		const state = {
			hotkeys: {
				toggleRecording: { code: "KeyR", meta: true, shift: true },
				restartRecording: { code: "F5", ctrl: true },
			},
			unavailable: ["restartRecording"],
		};
		// biome-ignore lint/suspicious/noExplicitAny: the bridge type has no test stubs
		const api = window.electronAPI as any;
		api.getGlobalHotkeys = async () => state;
		api.setGlobalHotkeysSuspended = async () => undefined;
		api.setGlobalHotkey = async (action: string) => {
			document.documentElement.dataset.clearedHotkey = action;
			return { success: true, state };
		};
	});
	await openEditor(page);
	await page.keyboard.press("Meta+Comma");
	await sections(page).getByRole("button", { name: "Keyboard shortcuts", exact: true }).click();
	const group = dashboard(page).getByRole("region", { name: "Recording, from any app" });
	await expect(
		group.getByRole("button", { name: "Change the shortcut for Start / stop recording" }),
	).toHaveText("⇧⌘R");
	await expect(
		group.getByRole("button", { name: "Change the shortcut for Restart recording" }),
	).toHaveText("⌃ F5");
	await expect(
		group.getByRole("button", { name: "Change the shortcut for Discard recording" }),
	).toHaveText("Not set");
	await expect(group.getByText(/^Another app is using this shortcut/)).toHaveCount(1);
	await group
		.getByRole("button", { name: "Clear the shortcut for Start / stop recording" })
		.click();
	await expect(page.locator("html")).toHaveAttribute("data-cleared-hotkey", "toggleRecording");
});
