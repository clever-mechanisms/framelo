import { installDesktopBridge } from "./bridge";
import { expect, test } from "./test";

type RecordingTestWindow = Window & { startTestRecording?: () => void };

test("camera menu sets the floating preview's shape, size and mirror, and remembers them", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		window.electronAPI.hudOverlaySetIgnoreMouse = async () => ({ success: true });
		window.electronAPI.getRecordingPreferences = async () => ({
			success: true,
			microphoneEnabled: false,
			webcamEnabled: true,
			systemAudioEnabled: false,
		});
		navigator.mediaDevices.getUserMedia = async () => {
			const canvas = document.createElement("canvas");
			canvas.getContext("2d")!.fillRect(0, 0, 320, 320);
			return canvas.captureStream(24);
		};
		navigator.mediaDevices.enumerateDevices = async () => [];
		// The floating preview exists while recording, once main has grown the
		// HUD window to the work area. The test starts recording when it is ready.
		window.electronAPI.onRecordingStateChanged = (callback) => {
			(window as RecordingTestWindow).startTestRecording = () =>
				callback({ recording: true });
			return () => undefined;
		};
		window.electronAPI.getHudOverlayBarLayout = async () => ({
			x: 0,
			y: 0,
			epoch: 1,
			fullWorkArea: true,
		});
	});
	await page.goto("/?windowType=hud-overlay");

	await page.getByRole("button", { name: /^Camera: / }).click();
	const menu = page.getByRole("dialog");
	const menuVideo = menu.locator("video");
	const mirror = menu.getByRole("switch", { name: "Mirror preview", exact: true });
	// The defaults keep the preview as it always was: mirrored, with rounded corners
	// (in the menu, the 8px of its rows).
	await expect(mirror).toBeChecked();
	await expect(menuVideo).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
	await expect(menuVideo.locator("..")).toHaveCSS("border-radius", "8px");
	await expect(
		menu.getByRole("grid", { name: "Size" }).getByRole("row", { name: "M" }),
	).toHaveAttribute("aria-selected", "true");

	await menu.getByRole("grid", { name: "Shape" }).getByRole("row", { name: "Circle" }).click();
	await expect(menuVideo.locator("..")).toHaveCSS("border-radius", "50%");
	await menu.getByText("Mirror preview", { exact: true }).click();
	await expect(mirror).not.toBeChecked();
	await expect(menuVideo).toHaveCSS("transform", "none");
	await menu.getByRole("grid", { name: "Size" }).getByRole("row", { name: "L" }).click();
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);

	const preview = page.locator("[data-resize-handle]").first().locator("..");
	const expectFloatingPreview = async () => {
		await page.waitForFunction(() =>
			Boolean((window as RecordingTestWindow).startTestRecording),
		);
		await page.evaluate(() => (window as RecordingTestWindow).startTestRecording?.());
		await expect(preview).toBeVisible();
		const box = (await preview.boundingBox())!;
		expect([box.width, box.height]).toEqual([416, 416]);
		await expect(preview).toHaveCSS("border-radius", "50%");
		// Not flipped: only the class's translateZ(0) layer hint is left.
		await expect(preview.locator("video")).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
		// The corner handles sit on the circle's edge, not in its clipped-off corners.
		const handle = (await preview.locator('[data-resize-handle="nw"]').boundingBox())!;
		const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const distance = Math.hypot(
			handle.x + handle.width / 2 - centre.x,
			handle.y + handle.height / 2 - centre.y,
		);
		expect(Math.abs(distance - box.width / 2)).toBeLessThan(2);
	};
	await expectFloatingPreview();

	await page.reload();
	await expectFloatingPreview();
	expect(errors).toEqual([]);
});
