import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { DEMO_CLICKS } from "./support/cursor-telemetry";
import { EDITOR_LOAD_TIMEOUT, serveLocalMedia, silenceMedia } from "./support/editor-media";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 90_000 });

const VIDEO = "/recordings/take.mp4";
const WEBCAM = "/recordings/take-webcam.mp4";

type Session = {
	videoPath: string;
	webcamPath?: string | null;
	timeOffsetMs?: number;
	hideOverlayCursorByDefault?: boolean;
	nativeCaptureUnavailable?: boolean;
};

/**
 * The editor right after a recording: main hands it the take's session (video, webcam, how to
 * present it) and the cursor telemetry recorded with it. `emitSession` sends a later session.
 */
async function openAfterRecording(page: Page, session: Session | null, query = "") {
	await installDesktopBridge(page);
	await silenceMedia(page);
	await serveLocalMedia(page, { [VIDEO]: "filmstrip.mp4", [WEBCAM]: "preview.mp4" });
	await installDesktopBridgeOverrides(
		page,
		({ session, samples }) => {
			let listener: ((session: unknown) => void) | null = null;
			Object.assign(window, { emitSession: (next: unknown) => listener?.(next) });
			Object.assign(window.electronAPI, {
				getCurrentRecordingSession: async () => ({ success: true, session }),
				getCurrentVideoPath: async () =>
					session ? { success: true, path: session.videoPath } : { success: false },
				getCursorTelemetry: async () => ({ success: true, samples }),
				setCurrentRecordingSession: async () => ({ success: true }),
				setCurrentVideoPath: async () => ({ success: true }),
				onRecordingSessionChanged: (callback: (session: unknown) => void) => {
					listener = callback;
					return () => {
						listener = null;
					};
				},
			});
		},
		{ session, samples: DEMO_CLICKS },
	);
	await page.goto(`/?windowType=editor${query}`);
}

const clip = (page: Page) => page.locator('[data-variant="clip"]');
const zooms = (page: Page) => page.locator('[data-variant="zoom"]');
const showCamera = (page: Page) => page.getByRole("switch", { name: "Show camera", exact: true });

async function waitForClip(page: Page) {
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
}

test("a fresh recording opens with its webcam and suggested zooms already added", async ({
	page,
}) => {
	await openAfterRecording(page, { videoPath: VIDEO, webcamPath: WEBCAM, timeOffsetMs: 120 });
	await waitForClip(page);
	await expect(page.getByText(/^Added \d+ suggested zooms?$/)).toBeVisible();
	await expect(zooms(page).first()).toBeVisible();
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	await expect(showCamera(page)).toBeChecked();

	// Main finishing the webcam later updates this recording; another recording's news doesn't.
	const emit = (session: unknown) =>
		page.evaluate((session) => {
			(window as unknown as { emitSession: (s: unknown) => void }).emitSession(session);
		}, session);
	await emit({ videoPath: "/recordings/other.mp4", webcamPath: null });
	await expect(showCamera(page)).toBeChecked();
	await emit({ videoPath: VIDEO, webcamPath: null });
	await expect(showCamera(page)).not.toBeChecked();
	await emit({ videoPath: `file://${VIDEO}`, webcamPath: `file://${WEBCAM}` });
	await expect(showCamera(page)).toBeChecked();
	await emit(null);
	await expect(showCamera(page)).toBeChecked();
});

test("a recording made without native capture explains the missing cursor", async ({ page }) => {
	await openAfterRecording(page, {
		videoPath: VIDEO,
		hideOverlayCursorByDefault: true,
		nativeCaptureUnavailable: true,
	});
	const notice = page.getByRole("dialog", {
		name: /we won’t be able to render an animated cursor overlay/,
	});
	await expect(notice).toBeVisible({ timeout: EDITOR_LOAD_TIMEOUT });
	await notice.getByRole("button", { name: "Okay", exact: true }).click();
	await expect(notice).toBeHidden();
	await waitForClip(page);
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	await expect(showCamera(page)).not.toBeChecked();
});

test("with automatic zooms off, a fresh recording opens without zooms", async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem(
			"framelo.editor.preferences",
			JSON.stringify({ autoApplyFreshRecordingAutoZooms: false }),
		);
	});
	await openAfterRecording(page, { videoPath: VIDEO });
	await waitForClip(page);
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	await expect(
		page.getByRole("switch", { name: "Add zooms to new recordings automatically" }),
	).not.toBeChecked();
	await expect(page.getByText("Zooms in this video · 0", { exact: true })).toBeVisible();
	await expect(zooms(page)).toHaveCount(0);
});

test("the dev launch option opens a recording with its webcam as if just recorded", async ({
	page,
}) => {
	await openAfterRecording(
		page,
		null,
		`&devOpenInput=file://${VIDEO}&devOpenWebcam=file://${WEBCAM}`,
	);
	await waitForClip(page);
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	await expect(showCamera(page)).toBeChecked();
});

test("without a recording the editor opens the library", async ({ page }) => {
	await openAfterRecording(page, null);
	await expect(page.getByRole("dialog", { name: "Projects dashboard" })).toBeVisible({
		timeout: EDITOR_LOAD_TIMEOUT,
	});
});
