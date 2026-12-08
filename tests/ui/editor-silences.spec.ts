import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import {
	EDITOR_LOAD_TIMEOUT,
	serveLocalMedia,
	silenceMedia,
	toggleSwitch,
} from "./support/editor-media";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 90_000 });

const VIDEO = "/recordings/talk.mp4";
const MIC = "/recordings/talk.mic.wav";

/** A transcript whose second phrase starts with a filler word. */
const CUES = [
	{
		id: "cue-1",
		startMs: 0,
		endMs: 1000,
		text: "Welcome back",
		language: "en",
		words: [
			{ text: "Welcome", startMs: 0, endMs: 500 },
			{ text: "back", startMs: 500, endMs: 1000, leadingSpace: true },
		],
	},
	{
		id: "cue-2",
		startMs: 4000,
		endMs: 5000,
		text: "um let's start",
		language: "en",
		words: [
			{ text: "um", startMs: 4000, endMs: 4400 },
			{ text: "let's", startMs: 4400, endMs: 4700, leadingSpace: true },
			{ text: "start", startMs: 4700, endMs: 5000, leadingSpace: true },
		],
	},
];

/**
 * The Audio tab of a recording with a mic sidecar. Main's silence detection answers with
 * `answer` (`{ throw }` rejects) until the test sets another with `answerSilences`.
 */
async function openAudioTab(page: Page, answer: unknown) {
	await installDesktopBridge(page);
	await silenceMedia(page);
	await serveLocalMedia(page, { [VIDEO]: "filmstrip.mp4", [MIC]: "filmstrip.mp4" });
	await installDesktopBridgeOverrides(
		page,
		({ video, mic, answer, cues }) => {
			let current = answer;
			Object.assign(window, {
				answerSilences: (next: unknown) => {
					current = next;
				},
			});
			Object.assign(window.electronAPI, {
				getCurrentVideoPath: async () => ({ success: true, path: video }),
				getVideoAudioFallbackPaths: async () => ({ success: true, paths: [mic] }),
				getWhisperSmallModelStatus: async () => ({
					success: true,
					exists: true,
					path: "/models/small.bin",
				}),
				generateAutoCaptions: async () => ({ success: true, cues }),
				detectRecordingSilences: async (request: { noiseDb: number }) => {
					document.documentElement.dataset.silenceThreshold = String(request.noiseDb);
					if (current && typeof current === "object" && "throw" in current)
						throw new Error(String(current.throw));
					return current;
				},
			});
		},
		{ video: VIDEO, mic: MIC, answer, cues: CUES },
	);
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
}

const status = (page: Page) =>
	page
		.locator("section")
		.filter({ has: page.getByText("Remove silences", { exact: true }) })
		.locator("output")
		.last();
const removeButton = (page: Page) =>
	page.getByRole("button", { name: "Remove from video", exact: true });

const TWO_PAUSES = {
	success: true,
	hasAudio: true,
	silences: [
		{ startMs: 1000, endMs: 2200 },
		{ startMs: 2300, endMs: 3900 },
	],
};

test("pauses and filler words are found, previewed and cut as one step", async ({ page }) => {
	await openAudioTab(page, { success: false, error: "ffmpeg failed" });
	await expect(status(page)).toContainText("Pauses could not be detected.");
	await expect(removeButton(page)).toBeDisabled();
	await page.evaluate((answer) => {
		(window as unknown as { answerSilences: (a: unknown) => void }).answerSilences(answer);
	}, TWO_PAUSES);
	await page.getByRole("button", { name: "Try again", exact: true }).click();
	await expect(status(page)).toContainText("2 cuts · saves");
	await expect(status(page)).toContainText("Pauses: 2 · Filler words: 0");

	// Only pauses of 2 s or more: neither counts.
	const lengths = page.getByRole("grid", { name: "Shortest pause", exact: true });
	await lengths.getByRole("row").last().click();
	await expect(status(page)).toContainText("Nothing to remove.");
	await lengths.getByRole("row").nth(1).click();
	await expect(status(page)).toContainText("2 cuts · saves");

	// Filler words need a transcript.
	const fillers = page.getByRole("switch", { name: "Filler words", exact: true });
	await expect(fillers).toBeDisabled();
	await expect(page.getByText("Generate captions in the Captions tab")).toBeVisible();
	await page.getByRole("radio", { name: "Captions", exact: true }).click();
	await page.getByRole("button", { name: "Generate captions", exact: true }).click();
	await expect(page.getByText("Generated 2 captions")).toBeVisible();
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	await expect(page.getByText(/Found in the captions:/)).toBeVisible();
	if (!(await fillers.isChecked())) await toggleSwitch(page, "Filler words");
	await expect(status(page)).toContainText("Filler words: 1");

	// Pauses and fillers both off: nothing to do.
	await toggleSwitch(page, "Pauses");
	await toggleSwitch(page, "Filler words");
	await expect(status(page)).toContainText("Turn on pauses or filler words.");
	await toggleSwitch(page, "Pauses");
	await toggleSwitch(page, "Filler words");

	await removeButton(page).click();
	await expect(page.getByText(/^Cuts removed: \d+ · [\d.]+ s shorter$/)).toBeVisible();
	const ends = await page
		.locator('[data-variant="clip"]')
		.evaluateAll((clips) => clips.map((clip) => Number(clip.getAttribute("data-end-ms"))));
	expect(Math.max(...ends)).toBeLessThan(6000);
	await expect(status(page)).toContainText("Nothing to remove.");
});

test("a new silence threshold listens again once the slider settles", async ({ page }) => {
	await openAudioTab(page, TWO_PAUSES);
	await expect(status(page)).toContainText("2 cuts");
	const threshold = page.getByRole("slider", { name: "Silence threshold", exact: true });
	const before = await page.locator("html").getAttribute("data-silence-threshold");
	await threshold.focus();
	await threshold.press("ArrowRight");
	await threshold.press("ArrowRight");
	await expect(status(page)).toContainText("Listening for pauses…");
	await expect(page.locator("html")).not.toHaveAttribute("data-silence-threshold", before ?? "");
	await expect(status(page)).toContainText("2 cuts");
});

test("silence that fills the whole video is not removed", async ({ page }) => {
	await openAudioTab(page, {
		success: true,
		hasAudio: true,
		silences: [{ startMs: 0, endMs: 6000 }],
	});
	await expect(status(page)).toContainText("Removing these would leave no video.");
	await expect(removeButton(page)).toBeDisabled();
});

for (const [name, answer, message] of [
	["no sound", { success: true, hasAudio: false }, "This video has no recorded sound"],
	["a failed request", { throw: "IPC closed" }, "Pauses could not be detected."],
] as const) {
	test(`a recording with ${name} explains why nothing is found`, async ({ page }) => {
		await openAudioTab(page, answer);
		await expect(status(page)).toContainText(message);
		await expect(removeButton(page)).toBeDisabled();
	});
}
