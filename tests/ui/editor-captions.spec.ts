import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { EDITOR_LOAD_TIMEOUT, serveLocalMedia, silenceMedia } from "./support/editor-media";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 90_000 });

const VIDEO = "/recordings/talk.mp4";
const MODEL = "/models/ggml-small.bin";

/** Whisper's answer for the recording: three phrases with word timings, as main returns them. */
const CUES = [
	{ id: "cue-1", startMs: 0, endMs: 2000, text: "Hello there friends" },
	{ id: "cue-2", startMs: 2000, endMs: 4000, text: "um this is Framelo" },
	{ id: "cue-3", startMs: 4000, endMs: 6000, text: "thanks for watching" },
].map((cue) => {
	const words = cue.text.split(" ");
	const step = (cue.endMs - cue.startMs) / words.length;
	return {
		...cue,
		words: words.map((text, index) => ({
			text,
			startMs: cue.startMs + Math.round(index * step),
			endMs: cue.startMs + Math.round((index + 1) * step),
			leadingSpace: index > 0,
		})),
	};
});

type Setup = { modelDownloaded: boolean; localRecording: boolean };

/** The editor with the speech model, Whisper and its download driven from the test. */
async function openEditor(page: Page, { modelDownloaded, localRecording }: Setup) {
	await installDesktopBridge(page, "filmstrip.mp4");
	await silenceMedia(page);
	if (localRecording) {
		await serveLocalMedia(page, { [VIDEO]: "filmstrip.mp4" });
		await installDesktopBridgeOverrides(
			page,
			(video) => {
				window.electronAPI.getCurrentVideoPath = async () => ({
					success: true,
					path: video,
				});
			},
			VIDEO,
		);
	}
	await installDesktopBridgeOverrides(
		page,
		({ modelDownloaded, model, cues }) => {
			let progress: ((state: unknown) => void) | null = null;
			const generation: { answer: unknown } = { answer: { success: true, cues } };
			Object.assign(window, {
				reportModelDownload: (state: unknown) => progress?.(state),
				answerCaptions: (answer: unknown) => {
					generation.answer = answer;
				},
			});
			Object.assign(window.electronAPI, {
				getWhisperSmallModelStatus: async () => ({
					success: true,
					exists: modelDownloaded,
					path: model,
				}),
				onWhisperSmallModelDownloadProgress: (callback: (state: unknown) => void) => {
					progress = callback;
					return () => {
						progress = null;
					};
				},
				downloadWhisperSmallModel: () =>
					new Promise((resolve) => {
						Object.assign(window, { finishModelDownload: resolve });
					}),
				deleteWhisperSmallModel: async () => ({ success: true }),
				generateAutoCaptions: async (request: { videoPath: string }) => {
					document.documentElement.dataset.captionSource = request.videoPath;
					const answer = generation.answer as { throw?: string };
					if (answer.throw) throw new Error(answer.throw);
					return answer;
				},
			});
		},
		{ modelDownloaded, model: MODEL, cues: CUES },
	);
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
	await page.getByRole("radio", { name: "Captions", exact: true }).click();
}

const call = (page: Page, name: string, arg?: unknown) =>
	page.evaluate(
		({ name, arg }) => (window as unknown as Record<string, (a: unknown) => void>)[name](arg),
		{ name, arg },
	);

test("the speech model downloads with progress, can fail, and is removed again", async ({
	page,
}) => {
	await openEditor(page, { modelDownloaded: false, localRecording: false });
	await expect(page.getByText("Download the speech model once to start.")).toBeVisible();
	const download = page.getByRole("button", { name: "Download speech model", exact: true });

	await download.click();
	await call(page, "reportModelDownload", { status: "downloading", progress: 37.4 });
	await expect(
		page.getByRole("button", { name: "Downloading speech model… 37%", exact: true }),
	).toBeDisabled();
	await expect(
		page.getByRole("progressbar", { name: "Downloading speech model", exact: true }),
	).toBeVisible();
	await call(page, "reportModelDownload", {
		status: "error",
		progress: 37,
		error: "The network connection was lost.",
	});
	await call(page, "finishModelDownload", { success: false, error: "Download failed" });
	await expect(page.getByText("The network connection was lost.")).toBeVisible();
	await expect(page.getByText("The speech model could not be downloaded.")).toBeVisible();

	await download.click();
	await call(page, "reportModelDownload", { status: "downloaded", progress: 100, path: MODEL });
	await call(page, "finishModelDownload", { success: true, path: MODEL });
	await expect(page.getByText("Speech model downloaded")).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Generate captions", exact: true }),
	).toBeVisible();

	await page.getByRole("button", { name: "Remove speech model", exact: true }).click();
	await expect(page.getByText("Speech model removed")).toBeVisible();
	await expect(download).toBeVisible();
});

test("captions need a recording on this computer", async ({ page }) => {
	// The fixture is served over http, like a video opened from the web: nothing to transcribe.
	await openEditor(page, { modelDownloaded: true, localRecording: false });
	await page.getByRole("button", { name: "Generate captions", exact: true }).click();
	await expect(page.getByText("No source video is loaded")).toBeVisible();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(0);
});

test("generated captions are edited by transcript: select, remove and cut words", async ({
	page,
}) => {
	await openEditor(page, { modelDownloaded: true, localRecording: true });
	const generate = page.getByRole("button", { name: "Generate captions", exact: true });

	await call(page, "answerCaptions", { success: false, error: "whisper exited with code 3" });
	await generate.click();
	await expect(page.getByText("whisper exited with code 3")).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-caption-source", VIDEO);

	await call(page, "answerCaptions", { success: true, cues: CUES });
	await generate.click();
	await expect(page.getByText("Generated 3 captions")).toBeVisible();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(3);
	await expect(page.getByText("3 captions on the timeline.")).toBeVisible();

	const words = page.getByRole("listbox", { name: "Transcript words", exact: true });
	const word = (text: string) => words.getByRole("option", { name: text, exact: true });
	const selection = page.locator("output").filter({ hasText: /word|selected/ });
	await expect(selection).toHaveText("No words selected");
	const removeButton = page.getByRole("button", { name: "Remove from captions", exact: true });
	await expect(removeButton).toBeDisabled();

	// Click, shift-click a range, Cmd-click to add and to drop a word.
	await word("there").click();
	await expect(selection).toHaveText("1 word · 0.7 s");
	await word("friends").click({ modifiers: ["Shift"] });
	await expect(selection).toHaveText("2 words · 1.3 s");
	await word("Framelo").click({ modifiers: ["ControlOrMeta"] });
	await expect(selection).toHaveText("3 words · 1.8 s");
	await word("Framelo").click({ modifiers: ["ControlOrMeta"] });
	await expect(selection).toHaveText("2 words · 1.3 s");
	await words.press("Escape");
	await expect(selection).toHaveText("No words selected");

	// The words fill the whole video: cutting all of them is refused.
	await word("Hello").click();
	await word("watching").click({ modifiers: ["Shift"] });
	await expect(selection).toHaveText("10 words · 6.0 s");
	await page.getByRole("button", { name: "Cut from video", exact: true }).click();
	await expect(page.getByText("At least part of the video has to stay.")).toBeVisible();
	await expect(word("Hello")).toHaveCount(1);

	// Arrow keys walk the words from the selection's edge.
	await word("Hello").click();
	await words.press("ArrowRight");
	await expect(word("there")).toHaveAttribute("aria-selected", "true");
	await words.press("ArrowLeft");
	await expect(word("Hello")).toHaveAttribute("aria-selected", "true");

	// Backspace removes a word from the captions only; the video keeps its length.
	await word("there").click();
	await words.press("Backspace");
	await expect(word("there")).toHaveCount(0);
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000");

	// Shift+Backspace cuts the filler word out of the video as well.
	await word("um").click();
	await words.press("Shift+Backspace");
	await expect(page.getByText("Cut 0.5 s from the video")).toBeVisible();
	await expect(word("um")).toHaveCount(0);
	const clipEnds = await page
		.locator('[data-variant="clip"]')
		.evaluateAll((clips) => clips.map((clip) => Number(clip.getAttribute("data-end-ms"))));
	expect(Math.max(...clipEnds)).toBeLessThan(6000);

	// The button removes from the captions too.
	await word("watching").click();
	await removeButton.click();
	await expect(word("watching")).toHaveCount(0);
	await expect(selection).toHaveText("No words selected");
});

test("a caption's text and timing are edited in the inspector", async ({ page }) => {
	await openEditor(page, { modelDownloaded: true, localRecording: true });
	await page.getByRole("button", { name: "Generate captions", exact: true }).click();
	const captions = page.locator('[data-variant="caption"]');
	await expect(captions).toHaveCount(3);
	await captions.nth(1).click();

	const text = page.getByRole("textbox", { name: "Text", exact: true });
	const start = page.getByRole("textbox", { name: "Start", exact: true });
	const end = page.getByRole("textbox", { name: "End", exact: true });
	await expect(text).toHaveValue("um this is Framelo");
	await expect(start).toHaveValue("0:02.0");
	await expect(end).toHaveValue("0:04.0");

	// Escape throws the draft away; Enter keeps the trimmed text; an empty draft is ignored.
	await text.fill("discard me");
	await text.press("Escape");
	await expect(text).toHaveValue("um this is Framelo");
	await text.fill("  This is Framelo  ");
	await text.press("Enter");
	await expect(text).toHaveValue("This is Framelo");
	await expect(captions.nth(1)).toContainText("This is Framelo");
	await text.fill("   ");
	await text.press("Enter");
	await expect(text).toHaveValue("This is Framelo");

	// Times take m:ss.s, milliseconds or hours; nonsense and inverted spans snap back.
	await start.fill("0:02.25");
	await start.press("Enter");
	await expect(captions.nth(1)).toHaveAttribute("data-start-ms", "2250");
	await expect(start).toHaveValue("0:02.3");
	await end.fill("0:00:03.1");
	await end.press("Enter");
	await expect(captions.nth(1)).toHaveAttribute("data-end-ms", "3100");
	await start.fill("soon");
	await start.press("Enter");
	await expect(start).toHaveValue("0:02.3");
	await start.fill("0:03.6");
	await start.press("Enter");
	await expect(start).toHaveValue("0:02.3");
	await expect(captions.nth(1)).toHaveAttribute("data-start-ms", "2250");
	// Retyping the shown value keeps the exact time instead of rounding it.
	await start.fill("2.25");
	await start.press("Enter");
	await expect(start).toHaveValue("0:02.3");

	await page.getByRole("button", { name: "Merge with next", exact: true }).click();
	await expect(captions).toHaveCount(2);
	await expect(text).toHaveValue("This is Framelo thanks for watching");
	await expect(page.getByRole("button", { name: "Merge with next", exact: true })).toBeDisabled();
});

test("a model file of your own, and failures while making or removing captions", async ({
	page,
}) => {
	await openEditor(page, { modelDownloaded: true, localRecording: true });
	await page.evaluate(() => {
		const answers = [{ success: false }, { success: true, path: "/models/ggml-large.bin" }];
		Object.assign(window.electronAPI, {
			openWhisperModelPicker: async () => answers.shift(),
			deleteWhisperSmallModel: async () => ({ success: false, error: "File is in use" }),
		});
	});
	// Fine-tune: a model file already on this computer. Cancelling the picker keeps the model.
	await page.getByRole("button", { name: "Speech model", exact: true }).click();
	const choose = page.getByRole("button", { name: "Choose model file…", exact: true });
	await choose.click();
	await expect(page.getByText("Whisper model selected")).toHaveCount(0);
	await choose.click();
	await expect(page.getByText("Whisper model selected")).toBeVisible();

	const generate = page.getByRole("button", { name: "Generate captions", exact: true });
	await call(page, "answerCaptions", { throw: "whisper crashed" });
	await generate.click();
	await expect(page.getByText("whisper crashed")).toBeVisible();
	await call(page, "answerCaptions", { success: false, message: "The model file is damaged" });
	await generate.click();
	await expect(page.getByText("The model file is damaged")).toBeVisible();
	await call(page, "answerCaptions", { success: true, cues: [], message: "No speech found" });
	await generate.click();
	await expect(page.getByText("No speech found")).toBeVisible();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(0);

	// Removing your own model file only stops using it; the downloaded model takes over.
	const remove = page.getByRole("button", { name: "Remove speech model", exact: true });
	await expect(page.getByText("Custom model: ggml-large.bin")).toBeVisible();
	await remove.click();
	await expect(page.getByText("Speech model downloaded")).toBeVisible();
	await remove.click();
	await expect(page.getByText("File is in use")).toBeVisible();
});

test("the caption on the preview is edited in place", async ({ page }) => {
	await openEditor(page, { modelDownloaded: true, localRecording: true });
	await page.getByRole("button", { name: "Generate captions", exact: true }).click();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(3);
	const caption = page.getByRole("button", { name: "Edit current caption", exact: true });
	const inline = page.getByRole("textbox", { name: "Edit current caption", exact: true });
	await expect(caption).toHaveText("Hello there friends");

	// Enter on the focused caption opens the editor; an emptied draft changes nothing.
	await caption.focus();
	await caption.press("Enter");
	await expect(inline).toBeFocused();
	await inline.fill("   ");
	await inline.press("Enter");
	await expect(caption).toHaveText("Hello there friends");

	// The same words with other spacing are not an edit either.
	await caption.dblclick();
	await inline.fill("Hello   there friends ");
	await inline.press("Enter");
	await expect(caption).toHaveText("Hello there friends");
	await expect(page.getByText("Caption updated")).toHaveCount(0);

	// Shift+Enter keeps typing on a new line; Enter saves.
	await caption.dblclick();
	await inline.fill("Hello there");
	await inline.press("Shift+Enter");
	await inline.pressSequentially("my friends");
	await expect(inline).toHaveValue("Hello there\nmy friends");
	await inline.press("Enter");
	await expect(page.getByText("Caption updated")).toBeVisible();
	await expect(caption).toContainText("my friends");
});

test("turning Show captions off hides preview captions while keeping decoupled sidecar export", async ({
	page,
}) => {
	await openEditor(page, { modelDownloaded: true, localRecording: true });
	await page.getByRole("button", { name: "Generate captions", exact: true }).click();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(3);

	const showCaptions = page.getByRole("switch", { name: "Show captions", exact: true });
	const showCaptionsControl = page
		.locator('[data-slot="switch"]')
		.filter({ has: showCaptions })
		.locator('[data-slot="switch-control"]');
	const caption = page.getByRole("button", { name: "Edit current caption", exact: true });
	const inline = page.getByRole("textbox", { name: "Edit current caption", exact: true });

	await expect(showCaptions).toBeChecked();
	await expect(caption).toHaveText("Hello there friends");

	// Turn Show captions off while cues remain on the timeline.
	await showCaptionsControl.click();
	await expect(showCaptions).not.toBeChecked();
	await expect(caption).toHaveCount(0);
	await expect(inline).toHaveCount(0);
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(3);

	// Sidecar export is decoupled from burn-in captions, so it stays available when cues exist.
	await page.getByRole("button", { name: "Export", exact: true }).click();
	const exportDialog = page.getByRole("dialog", { name: "Export", exact: true });
	await expect(exportDialog).toBeVisible();
	await exportDialog.getByRole("button", { name: "More options" }).click();
	await expect(
		exportDialog.getByRole("switch", { name: "Export captions file", exact: true }),
	).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(exportDialog).toHaveCount(0);

	// Turning Show captions back on restores preview captions.
	await showCaptionsControl.click();
	await expect(showCaptions).toBeChecked();
	await expect(inline).toHaveCount(0);
	await expect(caption).toHaveText("Hello there friends");
});

test("caption style presets, position and karaoke highlighting update the preview", async ({
	page,
}) => {
	await openEditor(page, { modelDownloaded: true, localRecording: true });
	await page.getByRole("button", { name: "Generate captions", exact: true }).click();
	await expect(page.locator('[data-variant="caption"]')).toHaveCount(3);

	const presets = page.locator("[data-caption-presets] [data-caption-preset]");
	await expect(presets).toHaveCount(6);

	const caption = page.getByRole("button", { name: "Edit current caption", exact: true });
	const positionWrapper = page.locator("[data-caption-position]");
	await expect(positionWrapper).toHaveAttribute("data-caption-position", "bottom");

	// Bold Social: uppercase, weight 800, transparent box, scaled active word.
	const boldSocial = page.locator('[data-caption-preset="boldSocial"]');
	await boldSocial.click();
	await expect(boldSocial).toHaveAttribute("aria-pressed", "true");
	await expect(caption).toHaveCSS("font-weight", "800");
	await expect(caption).toHaveCSS("text-transform", "uppercase");
	await expect(caption).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

	// Karaoke: dark translucent backdrop + active word pill highlight.
	const karaoke = page.locator('[data-caption-preset="karaoke"]');
	await karaoke.click();
	await expect(karaoke).toHaveAttribute("aria-pressed", "true");
	await expect(boldSocial).toHaveAttribute("aria-pressed", "false");
	await expect(caption).toHaveCSS("font-weight", "700");
	await expect(caption.locator("[data-caption-word-pill]")).toHaveCount(1);

	// Position controls move the caption between top, middle and bottom.
	const positionGroup = page.getByRole("grid", { name: "Position", exact: true });
	await positionGroup.getByRole("row", { name: "Top", exact: true }).click();
	await expect(positionWrapper).toHaveAttribute("data-caption-position", "top");
	await positionGroup.getByRole("row", { name: "Middle", exact: true }).click();
	await expect(positionWrapper).toHaveAttribute("data-caption-position", "middle");
	await positionGroup.getByRole("row", { name: "Bottom", exact: true }).click();
	await expect(positionWrapper).toHaveAttribute("data-caption-position", "bottom");
});
