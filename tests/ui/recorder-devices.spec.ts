import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

type Device = { deviceId: string; kind: string; label: string; groupId: string };

/**
 * Devices the way macOS reports them: unnamed until the app has asked for the microphone once.
 * `plug` and `unplug` change them and fire `devicechange`.
 */
async function installUnnamedDevices(page: Page, devices: Device[], denied = false) {
	await page.addInitScript(
		({ devices, denied }) => {
			let named = false;
			let current = devices;
			const mediaDevices = navigator.mediaDevices;
			Object.defineProperties(mediaDevices, {
				enumerateDevices: {
					value: async () =>
						current.map((device) => ({ ...device, label: named ? device.label : "" })),
				},
				getUserMedia: {
					value: async () => {
						if (denied) throw new DOMException("Permission denied", "NotAllowedError");
						named = true;
						document.documentElement.dataset.askedForMicrophone = "true";
						// A silent stream: nothing is captured or played.
						return new AudioContext().createMediaStreamDestination().stream;
					},
				},
			});
			Object.assign(window, {
				unplug: (deviceId: string) => {
					current = current.filter((device) => device.deviceId !== deviceId);
					mediaDevices.dispatchEvent(new Event("devicechange"));
				},
			});
		},
		{ devices, denied },
	);
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getRecordingPreferences = async () => ({
			success: true,
			microphoneEnabled: true,
			microphoneDeviceId: "usb-mic",
			webcamEnabled: false,
			systemAudioEnabled: false,
		});
	});
}

test("unnamed devices are named once Framelo asks for the microphone, and unplugging moves on", async ({
	page,
}) => {
	await installUnnamedDevices(page, [
		{ deviceId: "default", kind: "audioinput", label: "Default - USB Mic", groupId: "a" },
		{ deviceId: "built-in", kind: "audioinput", label: "MacBook Pro Microphone", groupId: "b" },
		{ deviceId: "usb-mic", kind: "audioinput", label: "USB Mic", groupId: "a" },
		{ deviceId: "cam-a", kind: "videoinput", label: "", groupId: "c" },
		{ deviceId: "cam-b", kind: "videoinput", label: "", groupId: "d" },
	]);
	await page.goto("/?windowType=hud-overlay");
	const microphone = page.getByRole("button", { name: /^Microphone: / });
	await expect(page.locator("html")).toHaveAttribute("data-asked-for-microphone", "true");
	await expect(microphone).toHaveAccessibleName("Microphone: USB Mic");

	await page.evaluate(() =>
		(window as unknown as { unplug: (id: string) => void }).unplug("usb-mic"),
	);
	await expect(microphone).toHaveAccessibleName("Microphone: MacBook Pro Microphone");

	// Cameras macOS hasn't named yet are numbered.
	await page.getByRole("button", { name: /^Camera: / }).click();
	await expect(page.getByRole("button", { name: "Camera 1", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Camera 2", exact: true })).toBeVisible();
});

test("without microphone access the microphones keep stand-in names", async ({ page }) => {
	await installUnnamedDevices(
		page,
		[{ deviceId: "usb-mic", kind: "audioinput", label: "USB Mic", groupId: "a" }],
		true,
	);
	await page.goto("/?windowType=hud-overlay");
	await expect(page.getByRole("button", { name: /^Microphone: / })).toHaveAccessibleName(
		"Microphone: Microphone usb-mic",
	);
});
