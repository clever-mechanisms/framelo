import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	exists,
	expect,
	importVideo,
	listFiles,
	type Page,
	saveStatus,
	test,
	timelineClips,
	writeClip,
} from "./fixtures";
import { writeProject } from "./support/projects";

function library(editor: Page) {
	return editor.getByRole("dialog", { name: "Projects dashboard" });
}

function projectCards(editor: Page) {
	return library(editor).getByRole("list", { name: "Your projects" });
}

/** Project menu ▸ Save as…, with `name` typed into the dialog it opens; returns that dialog. */
async function saveAs(editor: Page, name: string) {
	await editor.getByRole("button", { name: "Project menu" }).click();
	await editor.getByRole("menuitem", { name: /^Save as/ }).click();
	const dialog = editor.getByRole("dialog").filter({
		has: editor.getByRole("textbox", { name: "Project name" }),
	});
	await dialog.getByRole("textbox", { name: "Project name" }).fill(name);
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	return dialog;
}

test("a project can't take another project's name, and Save as writes a copy", async ({
	launch,
	profile,
}) => {
	const otherVideo = path.join(profile.mediaDir, "Other.mp4");
	await writeClip(otherVideo, { seconds: 1 });
	await fs.mkdir(profile.projectsDir, { recursive: true });
	const taken = await writeProject(
		path.join(profile.projectsDir, "Launch demo.frame"),
		otherVideo,
		{},
	);
	const takenBefore = await fs.readFile(taken, "utf8");
	const video = await profile.addMedia("clip-4s-720p.mp4");
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	await editor.getByRole("button", { name: "Rename project" }).click();
	const name = editor.getByRole("textbox", { name: "Project name" });
	await name.fill("Launch demo");
	await editor.keyboard.press("Enter");
	await expect(editor.getByText("A different project already uses this name")).toBeVisible();
	// The name stays open for another try.
	await name.fill("Launch demo v2");
	await editor.keyboard.press("Enter");
	await expect(editor.getByRole("button", { name: "Rename project" })).toHaveText(
		"Launch demo v2",
	);
	await expect(saveStatus(editor)).toHaveText(/^Saved/);
	// Let the rename's refusal toast go first, so the next check sees Save as's own refusal.
	await expect(editor.getByText("A different project already uses this name")).toHaveCount(0);

	const refused = await saveAs(editor, "Launch demo");
	await expect(editor.getByText("A different project already uses this name")).toBeVisible();
	await refused.getByRole("button", { name: "Cancel" }).click();
	await saveAs(editor, "Client copy");
	await expect(editor.getByRole("button", { name: "Rename project" })).toHaveText("Client copy");
	const copy = path.join(profile.projectsDir, "Client copy.frame");
	await expect.poll(() => exists(copy)).toBe(true);
	expect(JSON.parse(await fs.readFile(copy, "utf8")).videoPath).toBe(video);
	expect(await exists(path.join(profile.projectsDir, "Launch demo v2.frame"))).toBe(true);
	expect(await fs.readFile(taken, "utf8")).toBe(takenBefore);
});

test("projects open from the recorder bar and the File menu; the Library renames and deletes them", async ({
	launch,
	profile,
}) => {
	const video = await profile.addMedia("clip-4s-720p.mp4");
	await fs.mkdir(profile.projectsDir, { recursive: true });
	await writeProject(path.join(profile.projectsDir, "Onboarding.frame"), video, {});
	await writeProject(path.join(profile.projectsDir, "Old draft.frame"), video, {});
	const external = await writeProject(
		path.join(profile.mediaDir, "From a colleague.frame"),
		video,
		{ zoomRegions: [{ id: "zoom-1", startMs: 500, endMs: 1500, depth: 2 }] },
	);
	const app = await launch();
	const hud = await app.window("hud-overlay");
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);

	// The recorder bar's More ▸ Open project picks a file and shows it in the open editor.
	await app.stubOpenDialog([external]);
	await hud.getByRole("button", { name: "More", exact: true }).click();
	await hud.getByRole("button", { name: "Open project", exact: true }).click();
	await expect(editor.getByRole("button", { name: "Rename project" })).toHaveText(
		"From a colleague",
	);
	await expect(timelineClips(editor)).toHaveCount(1);
	await expect(editor.locator('[data-variant="zoom"]')).toHaveCount(1);

	// File ▸ Open Projects… shows the Library.
	await app.clickMenuItem("File", "Open Projects…");
	await expect(library(editor)).toBeVisible();

	// Rename in place: the card's name becomes a text field.
	await library(editor).getByRole("button", { name: "Options for Onboarding" }).click();
	await editor.getByRole("menuitem", { name: "Rename" }).click();
	await library(editor).getByRole("textbox", { name: "Project name" }).fill("Getting started");
	await editor.keyboard.press("Enter");
	const renamed = projectCards(editor).getByRole("button", {
		name: "Getting started",
		exact: true,
	});
	await expect(renamed).toBeVisible();
	await expect
		.poll(() => exists(path.join(profile.projectsDir, "Getting started.frame")))
		.toBe(true);
	expect(await exists(path.join(profile.projectsDir, "Onboarding.frame"))).toBe(false);

	// Show in folder is answered by Finder (stubbed for the run); deleting moves it to the Trash.
	const oldDraftOptions = library(editor).getByRole("button", { name: "Options for Old draft" });
	await oldDraftOptions.click();
	await editor.getByRole("menuitem", { name: "Show in folder" }).click();
	await oldDraftOptions.click();
	await editor.getByRole("menuitem", { name: "Delete project" }).click();
	await expect(
		projectCards(editor).getByRole("button", { name: "Old draft", exact: true }),
	).toHaveCount(0);
	const trashed = await listFiles(path.join(profile.userDataDir, "e2e-trash"));
	expect(trashed.some((file) => file.endsWith("Old draft.frame"))).toBe(true);

	await renamed.click();
	await expect(library(editor)).toHaveCount(0);
	await expect(editor.getByRole("button", { name: "Rename project" })).toHaveText(
		"Getting started",
	);
});
