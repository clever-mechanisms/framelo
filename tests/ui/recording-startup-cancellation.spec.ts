import { installDesktopBridge } from "./bridge";
import { expect, test } from "./test";

test("changing source during startup releases the microphone before picking", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		let releaseCapture!: () => void;
		const capturePending = new Promise<void>((resolve) => {
			releaseCapture = resolve;
		});
		const track = {
			kind: "audio",
			stop: () => {
				document.documentElement.dataset.trackStopped = "true";
			},
			getSettings: () => ({ width: 1920, height: 1080, frameRate: 30 }),
			applyConstraints: async () => undefined,
		};
		const mediaStream = {
			getTracks: () => [track],
			getAudioTracks: () => [track],
			getVideoTracks: () => [],
		};
		Object.defineProperties(navigator.mediaDevices, {
			getUserMedia: {
				value: async () => {
					document.documentElement.dataset.acquiringCapture = "true";
					await capturePending;
					return mediaStream;
				},
			},
			enumerateDevices: { value: async () => [] },
		});
		class MockRecorder {
			state = "inactive";
			mimeType = "audio/webm;codecs=opus";
			constructor(public stream: unknown) {}
			static isTypeSupported() {
				return true;
			}
			start() {
				this.state = "recording";
				document.documentElement.dataset.recorderStarted = "true";
			}
			stop() {
				this.state = "inactive";
			}
		}
		Object.assign(window, { MediaRecorder: MockRecorder });
		Object.assign(window.electronAPI, {
			getSelectedSource: async () => ({ id: "window:101:0", name: "Notes" }),
			getCountdownDelay: async () => ({ success: true, delay: 0 }),
			getRecordingPreferences: async () => ({
				success: true,
				microphoneEnabled: true,
				systemAudioEnabled: false,
				webcamEnabled: false,
			}),
			startNativeScreenRecording: async () => ({
				success: true,
				microphoneFallbackRequired: true,
			}),
			stopNativeScreenRecording: async () => ({ success: true, path: "/pending.mp4" }),
			deleteRecordingFile: async () => ({ success: true }),
			cancelCountdown: async () => {
				releaseCapture();
				return { success: true };
			},
			pickCaptureTarget: async () => {
				const html = document.documentElement;
				html.dataset.resourceReleasedBeforePick = String(
					html.dataset.trackStopped === "true",
				);
				return { success: false, canceled: true };
			},
		});
	});
	await page.goto("/?windowType=hud-overlay");
	const source = page.getByRole("button", { name: "Window: Notes", exact: true });
	await expect(source).toBeEnabled({ timeout: 15000 });
	await page.getByRole("button", { name: "Record", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-acquiring-capture", "true");
	await source.click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-resource-released-before-pick",
		"true",
	);
	await expect(page.locator("html")).toHaveAttribute("data-track-stopped", "true");
	await expect(page.locator("html")).not.toHaveAttribute("data-recorder-started");
	await expect(page.getByRole("button", { name: "Record", exact: true })).toBeEnabled();
});
