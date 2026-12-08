import { installDesktopBridgeOverrides } from "./bridge";
import {
	collectAlerts,
	expectRecorderCalls,
	FAKE_MEDIA_LAUNCH_OPTIONS,
	installFakeDesktop,
	recordButton,
	recorderCalls,
	recordingControls,
	savedFile,
} from "./support/recorder";
import { expect, type Page, test } from "./test";

// The desktop bridge has no native capture helper, so these takes go through the browser
// backend: a desktop getUserMedia stream recorded by MediaRecorder.
test.use({ launchOptions: FAKE_MEDIA_LAUNCH_OPTIONS });

async function startRecording(page: Page) {
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expect(recordingControls(page)).toBeVisible();
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(
		/^Recording in progress: /,
	);
}

const SCREEN_FILE = /^\/recordings\/recording-\d+\.webm$/;
const WEBCAM_FILE = /^\/recordings\/recording-\d+-webcam\.webm$/;

/** The path of the file main saved whose path matches `file`. */
async function savedPath(page: Page, file: RegExp) {
	const calls = await recorderCalls(page);
	const path = calls.find((entry) => entry.startsWith("saved:") && file.test(entry.slice(6)));
	expect(path, `a saved file matching ${file}`).toBeDefined();
	return (path as string).slice(6);
}

test("a screen take with system audio, microphone and camera pauses, resumes and opens in the editor", async ({
	page,
}) => {
	await installFakeDesktop(page, {
		microphone: true,
		systemAudio: true,
		webcam: true,
		countdown: 3,
	});
	await startRecording(page);
	await expectRecorderCalls(page, [
		"countdown:3",
		"capture:screen:1:0:audio",
		"microphone",
		"recording:true",
	]);

	await recordingControls(page).getByRole("button", { name: "Pause", exact: true }).click();
	await expect(recordingControls(page).getByText("Paused", { exact: true })).toBeVisible();
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/^PAUSED: /);
	await recordingControls(page).getByRole("button", { name: "Resume", exact: true }).click();
	await expect(recordingControls(page).getByText("Paused", { exact: true })).toHaveCount(0);
	await expectRecorderCalls(page, ["cursor-paused", "cursor-resumed"]);

	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
	await expectRecorderCalls(page, [
		"recording:false",
		/^saved:\/recordings\/recording-\d+\.webm$/,
		/^video:\/recordings\/recording-\d+\.webm$/,
		"finish",
		/^session:\/recordings\/recording-\d+\.webm\+\/recordings\/recording-\d+-webcam\.webm$/,
		"hud-closed",
	]);
	const screen = await savedFile(page, await savedPath(page, SCREEN_FILE));
	expect(screen).toMatchObject({ width: 640, height: 360 });
	const webcam = await savedFile(page, await savedPath(page, WEBCAM_FILE));
	expect(webcam?.width).toBeGreaterThan(0);
});

test("a take main can't stream to disk is kept in memory and saved with its duration", async ({
	page,
}) => {
	await installFakeDesktop(page, { webcam: true, streamUnavailable: true });
	await startRecording(page);
	await expectRecorderCalls(page, ["capture:screen:1:0:video", "recording:true"]);
	// Let a few chunks arrive before stopping.
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/00:01$/);
	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
	await expectRecorderCalls(page, [
		/^saved:.*\d\.webm$/,
		"finish",
		/-webcam\.webm$/,
		"hud-closed",
	]);
	const screen = await savedFile(page, await savedPath(page, SCREEN_FILE));
	// Without the main process's WebM fix-up, the renderer writes the duration itself.
	expect(screen?.duration).toBeGreaterThan(0.5);
	expect(Number.isFinite(screen?.duration)).toBe(true);
	// The camera records H.264, which Chromium labels video/x-matroska; it gets one too.
	const webcam = await savedFile(page, await savedPath(page, WEBCAM_FILE));
	expect(webcam?.width).toBeGreaterThan(0);
	expect(webcam?.duration).toBeGreaterThan(0.5);
	expect(Number.isFinite(webcam?.duration)).toBe(true);
});

test("a camera that can't start leaves the camera out of the take", async ({ page }) => {
	await installFakeDesktop(page, { webcam: true, cameraUnavailable: true });
	await startRecording(page);
	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
	await expectRecorderCalls(page, ["finish", "hud-closed"]);
	const calls = await recorderCalls(page);
	expect(calls.filter((entry) => entry.includes("-webcam"))).toEqual([]);
});

test("a screen whose id changed records the live display, and opens on the after-recording card", async ({
	page,
}) => {
	await installFakeDesktop(page, {
		source: { id: "screen:7:0", name: "Studio Display", display_id: "42" },
		liveSources: [
			{ id: "screen:1:0", name: "Built-in Display", display_id: "1" },
			{ id: "screen:9:0", name: "Studio Display", display_id: "42" },
		],
		afterRecordingCard: true,
	});
	await startRecording(page);
	await expectRecorderCalls(page, ["capture:screen:9:0:video"]);
	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
	await expectRecorderCalls(page, ["finish", /^card-ready:\/recordings\/recording-\d+\.webm$/]);
	expect(await recorderCalls(page)).not.toContain("hud-closed");
});

test("system audio and a denied microphone fall back to recording the screen alone", async ({
	page,
}) => {
	const alerts = collectAlerts(page);
	await installFakeDesktop(page, {
		microphone: true,
		systemAudio: true,
		systemAudioUnavailable: true,
		microphoneDenied: true,
	});
	await startRecording(page);
	await expect
		.poll(() => alerts)
		.toEqual([
			"System audio is not available for this source. Recording will continue without system audio.",
			"Microphone access was denied. Recording will continue without microphone audio.",
		]);
	await expectRecorderCalls(page, [
		"capture:screen:1:0:audio",
		"capture:screen:1:0:video",
		"recording:true",
	]);
	// The bar now says the take has no microphone.
	await expect(
		recordingControls(page).getByRole("img", { name: "Microphone: Off" }),
	).toBeVisible();
	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
	await expectRecorderCalls(page, ["finish", "hud-closed"]);
});

test("a display that can't be captured fails the start and leaves the bar ready", async ({
	page,
}) => {
	const alerts = collectAlerts(page);
	await installFakeDesktop(page, {
		source: { id: "screen:fallback:1", name: "Screen 1", display_id: "1" },
		liveSources: [],
	});
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expect
		.poll(() => alerts)
		.toEqual([
			"Failed to start recording: Selected display is not available for browser capture on this system.",
		]);
	await expect(recordButton(page)).toBeEnabled();
	await expect(recordingControls(page)).toHaveCount(0);
	expect(await recorderCalls(page)).toContain("recording:false");
});

test("Record without screen recording access opens the permissions instead", async ({ page }) => {
	await installFakeDesktop(page, {});
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getScreenRecordingPermissionStatus = async () => ({
			success: true,
			status: "denied",
		});
	});
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expect(page.locator("html")).toHaveAttribute("data-permissions-opened", "true");
	await expect(recordButton(page)).toBeEnabled();
	expect(await recorderCalls(page)).not.toContain("recording:true");
});

test("a source that went away before Record asks for another one", async ({ page }) => {
	const alerts = collectAlerts(page);
	await installFakeDesktop(page, {});
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getSelectedSource = async () =>
			"sourceClosed" in window ? null : { id: "window:7:0", name: "Notes", display_id: "" };
	});
	await page.goto("/?windowType=hud-overlay");
	await expect(page.getByRole("button", { name: "Window: Notes", exact: true })).toBeVisible();
	// The window closes while the bar still shows it.
	await page.evaluate(() => Object.assign(window, { sourceClosed: true }));
	await recordButton(page).click();
	await expect.poll(() => alerts).toEqual(["Please select a source to record"]);
	await expect(recordingControls(page)).toHaveCount(0);
});

test("when main can't save the take the bar says so and stays open", async ({ page }) => {
	await installFakeDesktop(page, {
		webcam: true,
		storeFailure: "The recordings folder is read-only",
		webcamStoreFailure: "The webcam file could not be written",
	});
	await startRecording(page);
	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
	await expect(page.getByText("The recordings folder is read-only")).toBeVisible();
	await expect(page.getByText("The webcam file could not be written")).toBeVisible();
	await expect(recordButton(page)).toBeEnabled();
	expect(await recorderCalls(page)).not.toContain("finish");
});

test("discarding a take deletes the screen and camera files and never opens the editor", async ({
	page,
}) => {
	await installFakeDesktop(page, { webcam: true });
	await startRecording(page);
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/00:01$/);
	await recordingControls(page)
		.getByRole("button", { name: "Discard recording", exact: true })
		.click();
	await expect(recordButton(page)).toBeEnabled();
	await expectRecorderCalls(page, [/^discarded:recording-\d+\.webm$/]);
	await expectRecorderCalls(page, [/^discarded:recording-\d+-webcam\.webm$/]);
	const calls = await recorderCalls(page);
	expect(calls.filter((entry) => entry.startsWith("saved:") || entry === "finish")).toEqual([]);
});
