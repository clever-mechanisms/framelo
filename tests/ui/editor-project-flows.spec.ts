import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { EDITOR_LOAD_TIMEOUT, serveLocalMedia, silenceMedia } from "./support/editor-media";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 90_000 });

const RECORDING = "/recordings/bench.mp4";
const WEBCAM = "/recordings/bench-webcam.mp4";

const dashboard = (page: Page) => page.getByRole("dialog", { name: "Projects dashboard" });

/** Queues the bridge's answers to `method`, one per call (the last one repeats). */
async function answerInTurn(page: Page, method: string, answers: unknown[]) {
	await installDesktopBridgeOverrides(
		page,
		({ method, answers }) => {
			const queue = [...answers];
			(window.electronAPI as unknown as Record<string, unknown>)[method] = async (
				...args: unknown[]
			) => {
				const calls = JSON.parse(document.documentElement.dataset.bridgeCalls ?? "[]");
				document.documentElement.dataset.bridgeCalls = JSON.stringify([
					...calls,
					[method, ...args.filter((arg) => typeof arg === "string")],
				]);
				const answer = queue.length > 1 ? queue.shift() : queue[0];
				if (answer && typeof answer === "object" && "throw" in answer)
					throw new Error(String(answer.throw));
				return answer;
			};
		},
		{ method, answers },
	);
}

async function openEditor(page: Page, query = "") {
	await silenceMedia(page);
	await serveLocalMedia(page, { [RECORDING]: "filmstrip.mp4", [WEBCAM]: "preview.mp4" });
	await page.goto(`/?windowType=editor${query}`);
}

/** Opens Preferences with ⌘, once the editor is up. */
async function openPreferences(page: Page) {
	await openEditor(page);
	await expect(page.getByRole("button", { name: "Project menu" })).toBeVisible({
		timeout: EDITOR_LOAD_TIMEOUT,
	});
	await page.keyboard.press("Meta+Comma");
	await expect(dashboard(page).getByRole("region", { name: "Preferences" })).toBeVisible();
}

const clip = (page: Page) => page.locator('[data-variant="clip"]');

test.describe("benchmark export launches", () => {
	test("open the named project", async ({ page }) => {
		await installDesktopBridge(page);
		await answerInTurn(page, "openProjectFileAtPath", [
			{
				success: true,
				path: "/projects/bench.frame",
				project: {
					version: 2,
					videoPath: RECORDING,
					editor: { clipRegions: [{ id: "c1", startMs: 0, endMs: 3000, speed: 1 }] },
				},
			},
		]);
		await openEditor(page, "&benchExport=1&benchProject=/projects/bench.frame");
		await expect(clip(page)).toHaveAttribute("data-end-ms", "3000", {
			timeout: EDITOR_LOAD_TIMEOUT,
		});
		await expect(page.getByRole("button", { name: "Rename project" })).toHaveText("bench");
	});

	for (const [name, answer, message] of [
		[
			"a project that can't be read",
			{ success: false, message: "File is damaged" },
			"Bench export failed to load project /projects/bench.frame: File is damaged",
		],
		[
			"a project without a reason",
			{ success: false },
			"Bench export failed to load project /projects/bench.frame: unknown error",
		],
		[
			"a project file that isn't a project",
			{ success: true, path: "/projects/bench.frame", project: { version: 2 } },
			"Bench export could not apply project /projects/bench.frame",
		],
	] as const) {
		test(`report ${name}`, async ({ page }) => {
			await installDesktopBridge(page);
			await answerInTurn(page, "openProjectFileAtPath", [answer]);
			await openEditor(page, "&benchExport=1&benchProject=/projects/bench.frame");
			await expect(page.getByRole("alert")).toContainText(message, {
				timeout: EDITOR_LOAD_TIMEOUT,
			});
		});
	}

	test("open the input recording with the configured camera look", async ({ page }) => {
		await installDesktopBridge(page);
		await answerInTurn(page, "setCurrentRecordingSession", [{ success: true }]);
		await openEditor(
			page,
			`&benchExport=1&benchInput=file://${RECORDING}&benchWebcamInput=file://${WEBCAM}&benchWebcamSize=30&benchWebcamShadow=0`,
		);
		await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
			timeout: EDITOR_LOAD_TIMEOUT,
		});
		await expect(page.locator("html")).toHaveAttribute(
			"data-bridge-calls",
			JSON.stringify([["setCurrentRecordingSession"]]),
		);
		await page.getByRole("radio", { name: "Camera", exact: true }).click();
		await expect(page.getByRole("switch", { name: "Show camera", exact: true })).toBeChecked();
		await expect(page.getByRole("slider", { name: "Size", exact: true })).toHaveValue("30");
	});

	test("open the input recording alone, or explain a missing input", async ({ page }) => {
		await installDesktopBridge(page);
		await answerInTurn(page, "setCurrentVideoPath", [{ success: true }]);
		await openEditor(page, `&benchExport=1&benchInput=file://${RECORDING}`);
		await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
			timeout: EDITOR_LOAD_TIMEOUT,
		});
		await page.getByRole("radio", { name: "Camera", exact: true }).click();
		await expect(page.getByText(/no camera/i).first()).toBeVisible();

		await page.goto("/?windowType=editor&benchExport=1");
		await expect(page.getByRole("alert")).toContainText("Bench export input path is missing.", {
			timeout: EDITOR_LOAD_TIMEOUT,
		});
	});
});

test("Save as names a copy, and explains every way it can fail", async ({ page }) => {
	await installDesktopBridge(page, "filmstrip.mp4");
	await answerInTurn(page, "saveProjectFileNamed", [
		{ success: false, message: "The disk is full" },
		{ throw: "Lost connection to the app" },
		{ success: false, canceled: true },
		{ success: true, path: "/projects/Launch demo.frame", projectId: "copy" },
	]);
	await openEditor(page);
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});

	await page.getByRole("button", { name: "Project menu" }).click();
	await page.getByRole("menuitem", { name: "Save as…" }).click();
	const dialog = page.getByRole("dialog", { name: "Save project" });
	const name = dialog.getByRole("textbox", { name: "Project name" });
	const save = dialog.getByRole("button", { name: "Save", exact: true });

	await name.fill("   ");
	await save.click();
	await expect(page.getByText("Project name is required")).toBeVisible();
	await expect(name).toBeFocused();

	await name.fill("Launch demo");
	await save.click();
	await expect(page.getByText("The disk is full")).toBeVisible();
	// The name stays selected so it can be corrected.
	await expect(name).toBeFocused();
	await save.click();
	await expect(page.getByText("Lost connection to the app")).toBeVisible();
	await save.click();
	await expect(page.getByText("Project save canceled")).toBeVisible();
	await expect(dialog).toBeVisible();

	// Saving captures a thumbnail of the preview first, which is slow on a busy machine.
	await save.click();
	await expect(dialog).toBeHidden({ timeout: EDITOR_LOAD_TIMEOUT });
	await expect(page.getByRole("button", { name: "Rename project" })).toHaveText("Launch demo");
});

test("the project name renames in place, and a failed rename keeps the field", async ({ page }) => {
	await installDesktopBridge(page, "filmstrip.mp4");
	await answerInTurn(page, "saveProjectFileNamed", [
		{ success: false, message: "A project with that name already exists" },
		{ success: true, path: "/projects/Renamed.frame", projectId: "renamed" },
	]);
	await openEditor(page);
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
	const rename = page.getByRole("button", { name: "Rename project" });
	const field = page.getByRole("textbox", { name: "Project name" });
	const original = (await rename.textContent())!;

	// Escape, an unchanged name and an empty one all leave the project as it was.
	await rename.click();
	await field.fill("Discarded");
	await field.press("Escape");
	await expect(rename).toHaveText(original);
	await rename.click();
	await field.press("Enter");
	await expect(rename).toHaveText(original);
	await rename.click();
	await field.fill("   ");
	await field.press("Enter");
	await expect(rename).toHaveText(original);
	await expect(page.locator("html")).not.toHaveAttribute(
		"data-bridge-calls",
		/saveProjectFileNamed/,
	);

	await rename.click();
	await field.fill("Renamed");
	await field.press("Enter");
	await expect(page.getByText("A project with that name already exists")).toBeVisible();
	await expect(field).toBeFocused();
	await field.press("Enter");
	await expect(rename).toHaveText("Renamed");
});

test("Import in the library opens media and projects, and reports what went wrong", async ({
	page,
}) => {
	await installDesktopBridge(page, "filmstrip.mp4");
	await answerInTurn(page, "openVideoFilePicker", [
		{ success: false, canceled: true },
		{ success: false, message: "That file type isn't supported" },
		{ success: true, kind: "media" },
		{ throw: "Picker crashed" },
	]);
	await openEditor(page);
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
	await page.getByRole("button", { name: "Library", exact: true }).click();
	const importButton = dashboard(page).getByRole("button", { name: "Import", exact: true });

	// Cancelling the picker changes nothing.
	await importButton.click();
	await expect(page.locator("html")).toHaveAttribute("data-bridge-calls", /openVideoFilePicker/);
	await expect(dashboard(page)).toBeVisible();
	await importButton.click();
	await expect(page.getByText("That file type isn't supported")).toBeVisible();
	await importButton.click();
	await expect(page.getByText("No media file selected")).toBeVisible();
	await importButton.click();
	await expect(dashboard(page).getByRole("alert")).toContainText(
		"Could not load file: Picker crashed",
	);
});

test("Import opens a project file or a recording from the library", async ({ page }) => {
	await installDesktopBridge(page, "filmstrip.mp4");
	await answerInTurn(page, "openVideoFilePicker", [
		{
			success: true,
			kind: "project",
			path: "/projects/Imported.frame",
			project: {
				version: 2,
				videoPath: RECORDING,
				editor: { clipRegions: [{ id: "c1", startMs: 0, endMs: 2500, speed: 1 }] },
			},
		},
		{ success: true, kind: "media", path: RECORDING },
	]);
	await openEditor(page);
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});

	await page.getByRole("button", { name: "Library", exact: true }).click();
	await dashboard(page).getByRole("button", { name: "Import", exact: true }).click();
	await expect(page.getByText("Project loaded from /projects/Imported.frame")).toBeVisible();
	await expect(clip(page)).toHaveAttribute("data-end-ms", "2500");
	// The timeline can show the project before the dashboard has finished closing.
	await expect(dashboard(page)).toHaveCount(0);

	// Importing the recording that is already open starts over with its full length.
	await page.getByRole("button", { name: "Library", exact: true }).click();
	await dashboard(page).getByRole("button", { name: "Import", exact: true }).click();
	await expect(page.getByText("Media imported")).toBeVisible();
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000");
	await expect(page.getByText("No video loaded")).toHaveCount(0);
});

test("General preferences reveal the projects folder, or say why they can't", async ({ page }) => {
	await installDesktopBridge(page);
	// The folder is there until the test removes it.
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getProjectsDirectory = async () =>
			document.documentElement.dataset.projectsFolderGone
				? { success: false, error: "Not found" }
				: { success: true, path: "/Users/me/Framelo Projects" };
	});
	await answerInTurn(page, "revealInFolder", [{ success: true }]);
	await openPreferences(page);
	const general = dashboard(page).getByRole("region", { name: "General" });
	await expect(general.getByText("/Users/me/Framelo Projects")).toBeVisible();
	const reveal = general.getByRole("button", { name: "Show in Finder", exact: true });
	await reveal.click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-bridge-calls",
		/\["revealInFolder","\/Users\/me\/Framelo Projects"\]/,
	);
	await page.evaluate(() => {
		document.documentElement.dataset.projectsFolderGone = "true";
	});
	await reveal.click();
	await expect(page.getByText("Could not open the folder.")).toBeVisible();
});

test("recording shortcuts are set by pressing keys, and problems are explained", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		const state: { hotkeys: Record<string, unknown>; unavailable: string[] } = {
			hotkeys: { toggleRecording: { code: "KeyR", meta: true, shift: true } },
			unavailable: [],
		};
		const api = window.electronAPI as unknown as Record<string, unknown>;
		api.getGlobalHotkeys = async () => state;
		api.setGlobalHotkeysSuspended = async (suspended: boolean) => {
			document.documentElement.dataset.hotkeysSuspended = String(suspended);
		};
		api.setGlobalHotkey = async (action: string, hotkey: { code: string; meta?: boolean }) => {
			if (hotkey.code === "KeyX") throw new Error("Registration crashed");
			if (!hotkey.meta) return { success: false, problem: "needsModifier", state };
			if (hotkey.code === "KeyR")
				return {
					success: false,
					problem: "duplicate",
					conflictWith: "toggleRecording",
					state,
				};
			state.hotkeys = { ...state.hotkeys, [action]: hotkey };
			return { success: true, state: { ...state } };
		};
	});
	await openPreferences(page);
	await dashboard(page)
		.getByRole("navigation", { name: "Preferences sections" })
		.getByRole("button", { name: "Keyboard shortcuts", exact: true })
		.click();
	const group = dashboard(page).getByRole("region", { name: "Recording, from any app" });
	const discard = group.getByRole("button", {
		name: "Change the shortcut for Discard recording",
	});
	const html = page.locator("html");

	// Recording pauses the global shortcuts so pressing a taken one doesn't start a recording.
	await discard.click();
	await expect(discard).toHaveText("Press keys…");
	await expect(html).toHaveAttribute("data-hotkeys-suspended", "true");
	await page.keyboard.press("Escape");
	await expect(discard).toHaveText("Not set");
	await expect(html).toHaveAttribute("data-hotkeys-suspended", "false");

	// A modifier on its own waits for the key; a plain key needs a modifier.
	await discard.click();
	await page.keyboard.down("Shift");
	await expect(discard).toHaveText("Press keys…");
	await page.keyboard.up("Shift");
	await page.keyboard.press("KeyD");
	await expect(page.getByText(/Use ⌘ or Ctrl together with another modifier key/)).toBeVisible();
	await expect(discard).toHaveText("Not set");

	await discard.click();
	await page.keyboard.press("Meta+Shift+KeyR");
	await expect(page.getByText("Already used for Start / stop recording.")).toBeVisible();
	await discard.click();
	await page.keyboard.press("Meta+KeyX");
	await expect(page.getByText("Error: Registration crashed")).toBeVisible();

	await discard.click();
	await page.keyboard.press("Meta+Alt+KeyD");
	await expect(discard).toHaveText("⌥⌘D");
});

test("a Google font is added for captions after its URL and name are checked", async ({ page }) => {
	await page.route("https://fonts.googleapis.com/**", (route) => {
		const family = new URL(route.request().url()).searchParams.get("family") ?? "";
		const name = family.split(":")[0].replaceAll("+", " ");
		// Broken: a face whose file is missing. Others resolve to a font every Mac has.
		const src = name === "Broken Sans" ? "url(/missing-font.woff2)" : 'local("Helvetica")';
		return route.fulfill({
			contentType: "text/css",
			body: `@font-face { font-family: "${name}"; src: ${src}; }`,
		});
	});
	await installDesktopBridge(page, "filmstrip.mp4");
	await openEditor(page);
	await expect(clip(page)).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
	await page.getByRole("radio", { name: "Captions", exact: true }).click();

	const openDialog = async () => {
		await page.getByRole("button", { name: /Font/ }).first().click();
		await page.getByRole("option", { name: "Add Google Font" }).click();
		return page.getByRole("dialog", { name: "Add a Google font" });
	};
	let dialog = await openDialog();
	const url = dialog.getByRole("textbox", { name: "Google Fonts import URL" });
	const name = dialog.getByRole("textbox", { name: "Display name" });
	const add = dialog.getByRole("button", { name: "Add font", exact: true });

	await add.click();
	await expect(page.getByText("Please enter a Google Fonts import URL")).toBeVisible();
	await url.fill("https://example.com/css2?family=Roboto");
	await add.click();
	await expect(page.getByText("Please enter a valid Google Fonts URL")).toBeVisible();
	await url.fill("https://fonts.googleapis.com/css2?family=");
	await add.click();
	await expect(page.getByText("Please enter a font name")).toBeVisible();
	await name.fill("Nameless");
	await add.click();
	await expect(page.getByText("Could not extract font family from URL")).toBeVisible();

	await name.fill("");
	await url.fill("https://fonts.googleapis.com/css2?family=Broken+Sans&display=swap");
	await expect(name).toHaveValue("Broken Sans");
	await add.click();
	await expect(page.getByText("The font could not be loaded.")).toBeVisible();

	await name.fill("");
	await url.fill("https://fonts.googleapis.com/css2?family=Brand+Sans:wght@400;700");
	await expect(name).toHaveValue("Brand Sans");
	await add.click();
	await expect(page.getByText('Font "Brand Sans" added successfully')).toBeVisible();
	await expect(dialog).toBeHidden();

	dialog = await openDialog();
	await url.fill("https://fonts.googleapis.com/css2?family=Brand+Sans");
	await add.click();
	await expect(page.getByText("This font has already been added.")).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await expect(dialog).toBeHidden();
});
