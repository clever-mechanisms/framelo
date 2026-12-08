import type { Locator } from "@playwright/test";
import {
	expectRecorderCalls,
	FAKE_MEDIA_LAUNCH_OPTIONS,
	type FakeDesktop,
	installFakeDesktop,
	pressGlobalHotkey,
	recordButton,
	recorderCalls,
	recordingControls,
} from "./support/recorder";
import { expect, type Page, test } from "./test";

test.use({ launchOptions: FAKE_MEDIA_LAUNCH_OPTIONS });

const bar = (page: Page) => page.locator(".launch-theme").first();
const grip = (page: Page) => bar(page).locator(".cursor-grab");
const passthrough = (page: Page) => page.locator("html");

async function box(locator: Locator) {
	const bounds = await locator.boundingBox();
	if (!bounds) throw new Error("Not visible");
	return bounds;
}

/** Presses on `locator`'s center and drags it by (dx, dy). */
async function drag(page: Page, locator: Locator, dx: number, dy: number) {
	// Waits until the element is stable and takes the pointer, so the press lands on it.
	await locator.hover();
	const from = await box(locator);
	const x = from.x + from.width / 2;
	const y = from.y + from.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y + dy, { steps: 6 });
	await page.mouse.up();
}

async function openBar(page: Page, desktop: FakeDesktop) {
	await installFakeDesktop(page, desktop);
	await page.goto("/?windowType=hud-overlay");
	await expect(recordButton(page)).toBeEnabled();
}

test("dragging the idle bar by its grip moves the HUD window", async ({ page }) => {
	await openBar(page, {});
	await drag(page, grip(page), 120, -40);
	// Main moves the compact window; the bar never translates inside it.
	await expectRecorderCalls(page, ["drag:start", "drag:move", "drag:end"]);
	expect(await bar(page).locator("..").getAttribute("style")).toContain(
		"translate3d(0px, 0px, 0px)",
	);
	// A right click is not a drag.
	await grip(page).click({ button: "right" });
	expect((await recorderCalls(page)).filter((call) => call === "drag:start")).toHaveLength(1);
});

test.describe("while the floating camera covers the work area", () => {
	test.beforeEach(async ({ page }) => {
		await openBar(page, { webcam: true, fullWorkArea: true });
		await recordButton(page).click();
		await expect(recordingControls(page)).toBeVisible();
	});

	test("the bar moves inside the window and stops at its edges", async ({ page }) => {
		const before = await box(bar(page));
		await drag(page, grip(page), -150, -80);
		await expect.poll(async () => (await box(bar(page))).x).toBeCloseTo(before.x - 150, 0);
		expect((await box(bar(page))).y).toBeCloseTo(before.y - 80, 0);
		// Still over the bar, so it keeps taking the mouse.
		await expect(passthrough(page)).toHaveAttribute("data-mouse-passthrough", "false");
		expect(await recorderCalls(page)).not.toContain("drag:start");

		await drag(page, grip(page), -5000, 5000);
		const clamped = await box(bar(page));
		expect(clamped.x).toBeCloseTo(0, 0);
		expect(clamped.y + clamped.height).toBeCloseTo(page.viewportSize()!.height, 0);
		// Released away from the bar: clicks pass through to the desktop again.
		await expect(passthrough(page)).toHaveAttribute("data-mouse-passthrough", "true");
	});

	test("the camera preview drags anywhere but ignores a tap", async ({ page }) => {
		const preview = page.locator("[data-resize-handle]").first().locator("..");
		await expect(preview).toBeVisible();
		const before = await box(preview);
		await drag(page, preview, 2, 1);
		expect(await box(preview)).toEqual(before);

		await drag(page, preview, -200, -120);
		await expect.poll(async () => (await box(preview)).x).toBeCloseTo(before.x - 200, 0);
		expect((await box(preview)).y).toBeCloseTo(before.y - 120, 0);
	});
});

test("system-wide shortcuts start, pause, restart, discard and stop a take", async ({ page }) => {
	await openBar(page, {});
	await pressGlobalHotkey(page, "toggleRecording");
	await expect(recordingControls(page)).toBeVisible();
	await pressGlobalHotkey(page, "togglePause");
	await expect(recordingControls(page).getByText("Paused", { exact: true })).toBeVisible();
	await pressGlobalHotkey(page, "togglePause");
	await expect(recordingControls(page).getByText("Paused", { exact: true })).toHaveCount(0);
	await pressGlobalHotkey(page, "restartRecording");
	await expectRecorderCalls(page, ["recording:true", "recording:false", "recording:true"]);
	await expectRecorderCalls(page, [/^discarded:recording-\d+\.webm$/]);
	await expect(recordingControls(page)).toBeVisible();
	await pressGlobalHotkey(page, "discardRecording");
	await expect(recordButton(page)).toBeEnabled();

	await pressGlobalHotkey(page, "toggleRecording");
	await expect(recordingControls(page)).toBeVisible();
	await pressGlobalHotkey(page, "toggleRecording");
	await expectRecorderCalls(page, ["finish", "hud-closed"]);
});

test("the start shortcut picks a source on screen when none is selected", async ({ page }) => {
	await installFakeDesktop(page, {});
	await page.addInitScript(() => {
		window.electronAPI.getSelectedSource = async () => null;
	});
	await page.goto("/?windowType=hud-overlay");
	await expect(recordButton(page)).toBeVisible();
	await pressGlobalHotkey(page, "toggleRecording");
	await expectRecorderCalls(page, ["pick-source"]);
	await expect(recordingControls(page)).toHaveCount(0);
});
