import {
	collectAlerts,
	expectRecorderCalls,
	FAKE_MEDIA_LAUNCH_OPTIONS,
	type FakeDesktop,
	installFakeDesktop,
	interruptRecording,
	microphoneSidecarOptions,
	NATIVE_VIDEO,
	nativeStartOptions,
	recordButton,
	recorderCalls,
	recordingControls,
	savedFile,
} from "./support/recorder";
import { expect, type Page, test } from "./test";

// Takes through the (fake) macOS capture helper. The helper can't record the microphone here,
// so the recorder bar records it as a sidecar with Chromium's fake microphone.
test.use({ launchOptions: FAKE_MEDIA_LAUNCH_OPTIONS });

const MIC_FALLBACK = { start: { microphoneFallbackRequired: true } };

async function startRecording(page: Page, desktop: FakeDesktop) {
	await installFakeDesktop(page, desktop);
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expect(recordingControls(page)).toBeVisible();
}

async function stopRecording(page: Page) {
	await recordingControls(page)
		.getByRole("button", { name: "Stop and edit", exact: true })
		.click();
}

test("a native take records the microphone beside it, pauses with it and saves it before the editor opens", async ({
	page,
}) => {
	await startRecording(page, { microphone: true, countdown: 3, native: MIC_FALLBACK });
	// The capture warms up paused behind the countdown, with the microphone ready.
	await expectRecorderCalls(page, [
		"native-start",
		"native-pause",
		"microphone",
		"countdown:3",
		"native-resume",
		"recording:true",
	]);
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/00:01$/);
	await recordingControls(page).getByRole("button", { name: "Pause", exact: true }).click();
	await expect(recordingControls(page).getByText("Paused", { exact: true })).toBeVisible();
	await recordingControls(page).getByRole("button", { name: "Resume", exact: true }).click();
	await expect(recordingControls(page).getByText("Paused", { exact: true })).toHaveCount(0);
	await stopRecording(page);

	await expectRecorderCalls(page, [
		"native-pause",
		"cursor-paused",
		"native-resume",
		"cursor-resumed",
		"native-stop",
		`saved:${NATIVE_VIDEO}.mic.webm`,
		`video:${NATIVE_VIDEO}`,
		"finish",
		`session:${NATIVE_VIDEO}+null`,
		"hud-closed",
	]);
	const microphone = await savedFile(page, `${NATIVE_VIDEO}.mic.webm`);
	expect(microphone?.size).toBeGreaterThan(0);
	const options = await microphoneSidecarOptions(page);
	expect(options).toMatchObject({
		browserMicrophoneProfile: "no-agc",
		mediaRecorder: { mimeType: expect.stringContaining("audio/webm"), timesliceMs: 250 },
		requestedConstraints: { audio: expect.any(Object) },
		mediaTrackSettings: expect.objectContaining({ trackReadyState: expect.any(String) }),
	});
	expect(options?.startDelayMs).toBeGreaterThanOrEqual(0);
	expect((options?.chunkEvents as unknown[]).length).toBeGreaterThan(1);
	const [pause] = options?.pauseIntervals as { startElapsedMs: number; durationMs: number }[];
	expect(pause.durationMs).toBeGreaterThanOrEqual(0);
	expect(pause.startElapsedMs).toBeGreaterThan(0);
});

test("the audio lab's raw microphone is requested without processing and noted in the sidecar", async ({
	page,
}) => {
	await startRecording(page, {
		microphone: true,
		microphoneProfile: "raw",
		native: MIC_FALLBACK,
	});
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/00:01$/);
	await stopRecording(page);
	await expectRecorderCalls(page, [`saved:${NATIVE_VIDEO}.mic.webm`, "finish"]);
	const options = await microphoneSidecarOptions(page);
	expect(options).toMatchObject({
		browserMicrophoneProfile: "raw",
		requestedBrowserMicrophoneProfile: "raw",
		requestedConstraints: {
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
		},
	});
	// Never paused, so no pause intervals.
	expect(options).not.toHaveProperty("pauseIntervals");
});

test("the helper records the chosen microphone and camera by name, and the camera file follows", async ({
	page,
}) => {
	await startRecording(page, { microphone: true, systemAudio: true, webcam: true, native: {} });
	expect(await nativeStartOptions(page)).toMatchObject({
		capturesSystemAudio: true,
		capturesMicrophone: true,
		microphoneDeviceId: "mic-1",
		microphoneLabel: "Fake Microphone",
		captureWebcam: true,
		webcamDeviceId: "cam-1",
		webcamLabel: "Fake Camera",
		prepareCountdown: false,
	});
	await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/00:01$/);
	await stopRecording(page);
	// The editor opens on the video; the renderer's camera file joins it once saved.
	await expectRecorderCalls(page, [
		"native-stop",
		`video:${NATIVE_VIDEO}`,
		"finish",
		new RegExp(`^session:${NATIVE_VIDEO}\\+/recordings/recording-\\d+-webcam\\.webm$`),
		"hud-closed",
	]);
	expect(await recorderCalls(page)).not.toContain(`saved:${NATIVE_VIDEO}.mic.webm`);
});

test("the helper's own camera recording is published with the take", async ({ page }) => {
	await startRecording(page, {
		webcam: true,
		native: {
			start: { nativeWebcam: true },
			stop: { webcamPath: "/recordings/native-webcam.mov", webcamTimeOffsetMs: 40 },
		},
	});
	await stopRecording(page);
	await expectRecorderCalls(page, [
		"native-stop",
		`video:${NATIVE_VIDEO}`,
		"finish",
		`session:${NATIVE_VIDEO}+/recordings/native-webcam.mov`,
		"hud-closed",
	]);
});

test("a stop the helper fails is recovered by main and still opens the editor", async ({
	page,
}) => {
	await startRecording(page, {
		microphone: true,
		native: {
			...MIC_FALLBACK,
			stop: { success: false, error: "Helper exited" },
			recover: {
				success: true,
				path: "/recordings/recovered.mp4",
				webcamPath: "/recordings/recovered-webcam.mov",
			},
		},
	});
	await stopRecording(page);
	await expectRecorderCalls(page, [
		"native-stop",
		"native-recover",
		"saved:/recordings/recovered.mp4.mic.webm",
		"session:/recordings/recovered.mp4+/recordings/recovered-webcam.mov",
		"finish",
		"hud-closed",
	]);
});

test("a stop nothing can recover tells the user what the helper reported", async ({ page }) => {
	await startRecording(page, {
		native: {
			stop: { success: false, error: "Helper exited" },
			diagnostics: {
				error: "The encoder stopped responding",
				outputPath: "/recordings/partial.mp4",
				fileSizeBytes: 2048,
			},
		},
	});
	await stopRecording(page);
	await expect(
		page.getByText(
			"Failed to finish the macOS recording, so the editor was not opened. The encoder stopped responding. Saved file: /recordings/partial.mp4",
		),
	).toBeVisible();
	await expect(recordButton(page)).toBeEnabled();
	expect(await recorderCalls(page)).not.toContain("finish");
});

test("a microphone track main can't save keeps the video and says where it is", async ({
	page,
}) => {
	await startRecording(page, {
		microphone: true,
		microphoneStoreFailure: "The disk is full",
		native: MIC_FALLBACK,
	});
	await stopRecording(page);
	await expect(
		page.getByText(
			"The disk is full. Recording was saved without the fallback microphone track.",
		),
	).toBeVisible();
	await expect(
		page.getByText(
			`The microphone audio track could not be saved. The video was saved at ${NATIVE_VIDEO}.`,
		),
	).toBeVisible();
	expect(await recorderCalls(page)).not.toContain("finish");
});

test("a denied microphone stops a native start and throws its capture away", async ({ page }) => {
	const alerts = collectAlerts(page);
	await installFakeDesktop(page, {
		microphone: true,
		microphoneDenied: true,
		native: MIC_FALLBACK,
	});
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expect(
		page.getByText("Microphone permission denied. Recording was not started."),
	).toBeVisible();
	await expect
		.poll(() => alerts)
		.toEqual([
			"Failed to start recording: Microphone capture could not start: Permission denied",
		]);
	await expectRecorderCalls(page, ["native-start", "native-stop", `deleted:${NATIVE_VIDEO}`]);
	await expect(recordButton(page)).toBeEnabled();
	await expect(recordingControls(page)).toHaveCount(0);
});

test("a native start the helper refuses names the reason, unless main already told the user", async ({
	page,
}) => {
	const alerts = collectAlerts(page);
	await installFakeDesktop(page, {
		native: { start: { success: false, error: "Screen Recording access was revoked" } },
	});
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expect
		.poll(() => alerts)
		.toEqual(["Failed to start recording: Screen Recording access was revoked"]);
	await expect(recordButton(page)).toBeEnabled();
});

test("cancelling the countdown throws the warm capture away", async ({ page }) => {
	await installFakeDesktop(page, {
		microphone: true,
		countdown: 3,
		countdownCancelled: true,
		native: MIC_FALLBACK,
	});
	await page.goto("/?windowType=hud-overlay");
	await recordButton(page).click();
	await expectRecorderCalls(page, [
		"native-start",
		"native-pause",
		"countdown:3",
		"native-stop",
		`deleted:${NATIVE_VIDEO}`,
	]);
	await expect(recordButton(page)).toBeEnabled();
	await expect(recordingControls(page)).toHaveCount(0);
});

test.describe("when the recorded window closes", () => {
	const WINDOW_CLOSED = "The window you were recording was closed.";

	test("keeping the take recovers it, with the camera file, into the editor", async ({
		page,
	}) => {
		await startRecording(page, {
			webcam: true,
			native: { recover: { success: true, path: "/recordings/kept.mp4" } },
		});
		await interruptRecording(page, "window-unavailable", WINDOW_CLOSED);
		await expectRecorderCalls(page, [
			"recording:false",
			"asked-keep",
			"native-recover",
			/^session:\/recordings\/kept\.mp4\+\/recordings\/recording-\d+-webcam\.webm$/,
			"finish",
			"hud-closed",
		]);
	});

	test("discarding the take deletes it and its camera file, then offers another source", async ({
		page,
	}) => {
		await startRecording(page, { webcam: true, native: { keepInterrupted: false } });
		await expect(recordingControls(page).getByRole("timer")).toHaveAccessibleName(/00:01$/);
		await interruptRecording(page, "window-unavailable", WINDOW_CLOSED);
		await expectRecorderCalls(page, [
			"asked-keep",
			"native-discard",
			/^deleted:\/recordings\/recording-\d+-webcam\.webm$/,
			"source-selector",
		]);
		await expect(recordButton(page)).toBeEnabled();
	});

	test("a discard main can't finish says the file may remain", async ({ page }) => {
		await startRecording(page, { native: { keepInterrupted: false, discardFails: true } });
		await interruptRecording(page, "window-unavailable", WINDOW_CLOSED);
		await expect(
			page.getByText(
				"Couldn't delete the discarded recording. It may still be in your recordings folder.",
			),
		).toBeVisible();
		await expectRecorderCalls(page, ["native-discard", "source-selector"]);
	});

	test("a take that can't be recovered explains why and offers another source", async ({
		page,
	}) => {
		const alerts = collectAlerts(page);
		await startRecording(page, { native: {} });
		await interruptRecording(page, "window-unavailable", WINDOW_CLOSED);
		await expect.poll(() => alerts).toEqual([WINDOW_CLOSED]);
		await expectRecorderCalls(page, ["native-recover", "source-selector"]);
		await expect(recordButton(page)).toBeEnabled();
	});
});

test("any other interruption with nothing to recover is reported without asking", async ({
	page,
}) => {
	const DISCONNECTED = "The display was disconnected.";
	await startRecording(page, { native: {} });
	await interruptRecording(page, "display-unavailable", DISCONNECTED);
	await expect(page.getByText(DISCONNECTED)).toBeVisible();
	await expect(recordButton(page)).toBeEnabled();
	expect(await recorderCalls(page)).not.toContain("asked-keep");
});
