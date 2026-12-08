import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import {
	EDITOR_LOAD_TIMEOUT,
	inkedPixels,
	installWaveformPeaks,
	isPlayingMedia,
	serveLocalMedia,
	silenceMedia,
	toggleSwitch,
} from "./support/editor-media";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 90_000 });

const VIDEO = "/recordings/demo.mp4";
const MIC = "/recordings/demo.mic.wav";
const SYSTEM = "/recordings/demo.system.wav";
const MUSIC = "/music/theme.m4a";

type CompanionAudio =
	| { success: boolean; paths?: string[]; silentPaths?: string[]; error?: string }
	| { reject: string };

/**
 * A saved project of a recording whose clip shows its recorded tracks. `companion` is main's
 * answer for the recording's mic and system sidecars.
 */
async function openRecordingProject(
	page: Page,
	companion: CompanionAudio,
	sidecars: string[] = [MIC, SYSTEM],
	editor: Record<string, unknown> = {},
) {
	await installDesktopBridge(page);
	await silenceMedia(page);
	await serveLocalMedia(page, {
		[VIDEO]: "filmstrip.mp4",
		[MIC]: "filmstrip.mp4",
		[SYSTEM]: "filmstrip.mp4",
		[MUSIC]: "filmstrip.mp4",
	});
	await installWaveformPeaks(page, sidecars, 6000);
	await installDesktopBridgeOverrides(
		page,
		({ video, companion, editor }) => {
			Object.assign(window.electronAPI, {
				getCurrentVideoPath: async () => ({ success: true, path: video }),
				loadCurrentProjectFile: async () => ({
					success: true,
					path: "/projects/demo.frame",
					project: {
						version: 2,
						videoPath: video,
						editor: {
							clipRegions: [
								{
									id: "clip-1",
									startMs: 0,
									endMs: 6000,
									speed: 1,
									showSourceAudio: true,
								},
							],
							...editor,
						},
					},
				}),
				getVideoAudioFallbackPaths: async () => {
					if ("reject" in companion) throw new Error(companion.reject);
					return companion;
				},
			});
		},
		{ video: VIDEO, companion, editor },
	);
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
}

const lane = (page: Page, label: string) =>
	page.locator('[data-variant="audio"]').filter({ hasText: label }).locator("canvas");

test("recorded mic and system tracks draw their waveforms and follow the Audio tab", async ({
	page,
}) => {
	await openRecordingProject(page, { success: true, paths: [MIC, SYSTEM] });
	const mic = lane(page, "Microphone");
	const system = lane(page, "System audio");
	await expect.poll(() => inkedPixels(mic)).toBeGreaterThan(0);
	await expect.poll(() => inkedPixels(system)).toBeGreaterThan(0);

	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	const micVolume = page.getByRole("slider", { name: "Microphone", exact: true });
	const fullVolume = await inkedPixels(mic);
	await micVolume.focus();
	await micVolume.press("Home");
	await expect(micVolume).toHaveValue("0");
	// A silent track draws a flat line: nothing left to see.
	await expect.poll(() => inkedPixels(mic)).toBe(0);
	expect(await inkedPixels(system)).toBeGreaterThan(0);
	await micVolume.press("End");
	await expect.poll(() => inkedPixels(mic)).toBe(fullVolume);

	// Evening out loudness lifts the quiet parts of both waveforms.
	await toggleSwitch(page, "Even out loudness");
	await expect.poll(() => inkedPixels(mic)).toBeGreaterThan(fullVolume);
});

/** The inked pixels of every clip's microphone waveform, in timeline order. */
const micInk = (page: Page) =>
	page
		.locator('[data-variant="audio"]')
		.filter({ hasText: "Microphone" })
		.locator("canvas")
		.evaluateAll((canvases) =>
			canvases.map((node) => {
				const canvas = node as HTMLCanvasElement;
				const context = canvas.getContext("2d");
				if (!context || canvas.width === 0 || canvas.height === 0) return 0;
				const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
				let inked = 0;
				for (let index = 3; index < data.length; index += 4) if (data[index] > 0) inked++;
				return inked;
			}),
		);

async function splitClipInHalf(page: Page) {
	const clips = page.locator('[data-variant="clip"]');
	const box = (await clips.first().locator(".timeline-block").boundingBox())!;
	const row = (await page.locator('[data-timeline-row="row-clip"]').boundingBox())!;
	await page.mouse.click(box.x + box.width / 2, row.y - 8);
	await page.getByRole("button", { name: "Split at playhead (C)", exact: true }).click();
	await expect(clips).toHaveCount(2);
}

test("both halves of a split clip keep its own microphone volume, also after undo", async ({
	page,
}) => {
	const muted = { volume: 0, normalize: false };
	await openRecordingProject(page, { success: true, paths: [MIC, SYSTEM] }, [MIC, SYSTEM], {
		sourceAudioTrackSettingsByClip: { "clip-1": { mic: muted } },
	});
	const clips = page.locator('[data-variant="clip"]');
	// The clip's own setting turns its microphone down: a flat waveform.
	await expect.poll(() => micInk(page)).toEqual([0]);

	await splitClipInHalf(page);
	await expect.poll(() => micInk(page)).toEqual([0, 0]);

	// Undo brings the one clip back. Its settings reset to neutral, a new split's halves (their
	// ids come back) follow the clip, not what the undone halves had.
	await page.keyboard.press("Meta+z");
	await expect(clips).toHaveCount(1);
	await clips.first().click({ position: { x: 50, y: 20 } });
	await page.getByRole("button", { name: "Reset audio settings", exact: true }).click();
	await expect.poll(async () => (await micInk(page))[0] ?? 0).toBeGreaterThan(0);
	await splitClipInHalf(page);
	await expect
		.poll(async () => {
			const inks = await micInk(page);
			return inks.length === 2 && inks.every((inked) => inked > 0);
		})
		.toBe(true);
});

test("Clean up voice reports progress and why the microphone was left as recorded", async ({
	page,
}) => {
	await installDesktopBridgeOverrides(page, () => {
		const pending: Array<(response: unknown) => void> = [];
		let progress: ((payload: unknown) => void) | null = null;
		Object.assign(window.electronAPI, {
			cleanMicTrack: (request: { sourcePath: string; level: string }) => {
				document.documentElement.dataset.cleanRequest = `${request.level}:${request.sourcePath}`;
				return new Promise((resolve) => pending.push(resolve));
			},
			onVoiceCleanupProgress: (callback: (payload: unknown) => void) => {
				progress = callback;
				return () => {
					progress = null;
				};
			},
		});
		Object.assign(window, {
			reportCleanupProgress: (payload: unknown) => progress?.(payload),
			finishCleanup: (response: unknown) => pending.shift()?.(response),
		});
	});
	await openRecordingProject(page, { success: true, paths: [MIC, SYSTEM] });
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	const cleanup = page.getByRole("grid", { name: "Clean up voice", exact: true });
	const status = page.locator("[data-voice-cleanup]");
	await expect(status).toContainText("Removes steady background noise");

	const finish = (response: object) =>
		page.evaluate((response) => {
			(window as unknown as { finishCleanup: (r: object) => void }).finishCleanup(response);
		}, response);

	await cleanup.getByRole("row", { name: "Light", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-clean-request", `light:${MIC}`);
	await expect(status).toContainText("Cleaning up the microphone… 0%");
	await page.evaluate((mic) => {
		const report = (window as unknown as { reportCleanupProgress: (p: object) => void })
			.reportCleanupProgress;
		// Progress for another file is another job's.
		report({ sourcePath: "/elsewhere.wav", level: "light", progress: 0.9 });
		report({ sourcePath: mic, level: "light", progress: 0.42 });
	}, MIC);
	await expect(status).toContainText("Cleaning up the microphone… 42%");
	await finish({ status: "skipped" });
	await expect(status).toContainText("No pause to learn the background noise from");

	await cleanup.getByRole("row", { name: "Balanced", exact: true }).click();
	await finish({ status: "unsupported" });
	await expect(status).toContainText("this copy of FFmpeg cannot clean audio");

	await cleanup.getByRole("row", { name: "Strong", exact: true }).click();
	await finish({ status: "error", error: "ffmpeg crashed" });
	await expect(status).toContainText("Could not clean up the microphone");

	// A microphone turned all the way down is not worth cleaning.
	const micVolume = page.getByRole("slider", { name: "Microphone", exact: true });
	await micVolume.focus();
	await micVolume.press("Home");
	await expect(status).toContainText("turned down too far to clean up");

	// Reset puts the volume back and turns the cleanup off.
	await page.getByRole("button", { name: "Reset", exact: true }).click();
	await expect(micVolume).toHaveValue("1");
	await expect(cleanup.getByRole("row", { name: "Off", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
});

test("a recording without its own microphone track explains why it can't be cleaned", async ({
	page,
}) => {
	await openRecordingProject(page, { success: true, paths: [SYSTEM] }, [SYSTEM]);
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	await expect(page.getByText("Needs its own microphone track.")).toBeVisible();
	await expect(lane(page, "System audio")).toHaveCount(1);
	await expect(lane(page, "Microphone")).toHaveCount(0);
});

test("a silent microphone track is reported", async ({ page }) => {
	await openRecordingProject(page, { success: true, paths: [MIC, SYSTEM], silentPaths: [MIC] });
	await expect(page.getByText("No audio was detected in the microphone track.")).toBeVisible();
});

for (const [name, companion, message] of [
	[
		"an error from main",
		{ success: false, error: "Permission denied" },
		"Could not load companion audio sources: Permission denied",
	],
	[
		"no reason",
		{ success: false },
		"Could not load companion audio sources. Playback and export may miss microphone audio.",
	],
	[
		"a failed request",
		{ reject: "IPC closed" },
		"Could not load companion audio sources: Error: IPC closed",
	],
] as const) {
	test(`companion audio that fails with ${name} is reported`, async ({ page }) => {
		await openRecordingProject(page, companion);
		await expect(page.getByText(message)).toBeVisible();
	});
}

test("music added from the Audio tab shows its waveform and plays with the preview", async ({
	page,
}) => {
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.openAudioFilePicker = async () => ({
			success: true,
			path: "/music/theme.m4a",
		});
	});
	await openRecordingProject(page, { success: true, paths: [] }, [MUSIC]);
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	await expect(page.getByText("No music or sounds yet.")).toBeVisible();
	await page.getByRole("button", { name: "Add audio file", exact: true }).last().click();
	// The new region is selected: the inspector shows the file and its volume.
	await expect(page.getByRole("heading", { name: "theme.m4a", exact: true })).toBeVisible();
	const region = page.locator('[data-variant="audio"]').filter({ hasText: "theme" });
	await expect.poll(() => inkedPixels(region.locator("canvas"))).toBeGreaterThan(0);

	await page.getByRole("button", { name: "Play", exact: true }).click();
	await expect.poll(() => isPlayingMedia(page, MUSIC)).toBe(true);
	await page.getByRole("button", { name: "Pause", exact: true }).click();
	await expect.poll(() => isPlayingMedia(page, MUSIC)).toBe(false);
});
