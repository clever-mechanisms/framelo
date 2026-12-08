import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	expect,
	importVideo,
	listFiles,
	saveStatus,
	test,
	timelineClips,
} from "./fixtures";

test("edits are saved to the project and come back after a relaunch", async ({
	launch,
	profile,
}) => {
	const video = await profile.addMedia("clip-4s-720p.mp4");
	let app = await launch();
	let editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	// Name the project, give the recording more padding, add a zoom and save.
	await editor.getByRole("button", { name: "Rename project" }).click();
	await editor.getByRole("textbox", { name: "Project name" }).fill("Launch demo");
	await editor.keyboard.press("Enter");
	const padding = editor.getByRole("slider", { name: "Padding", exact: true });
	await padding.focus();
	for (let step = 0; step < 5; step += 1) await editor.keyboard.press("ArrowRight");
	await expect(padding).toHaveValue("25");
	await editor.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	await expect(editor.locator('[data-variant="zoom"]')).toHaveCount(1);
	await expect(saveStatus(editor)).toHaveText(/^Unsaved changes/);
	await editor.getByRole("button", { name: "Project menu" }).click();
	await editor.getByRole("menuitem", { name: /^Save project/ }).click();
	await expect(saveStatus(editor)).toHaveText(/^Saved/);

	// The project is a file in the projects folder, named after the project, that points at the
	// original video and holds the edits.
	const projectFile = path.join(profile.projectsDir, "Launch demo.frame");
	// Renaming moves the autosaved untitled project, so there is just the one.
	const projects = async () =>
		(await listFiles(profile.projectsDir)).filter((file) => file.endsWith(".frame"));
	await expect.poll(projects).toEqual([projectFile]);
	const project = JSON.parse(await fs.readFile(projectFile, "utf8"));
	expect(project.videoPath).toBe(video);
	expect(project.editor.zoomRegions).toHaveLength(1);
	expect(JSON.stringify(project.editor.padding)).toContain("25");

	await app.close();
	app = await launch();
	editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);

	const library = editor.getByRole("dialog", { name: "Projects dashboard" });
	const card = library
		.getByRole("list", { name: "Your projects" })
		.getByRole("button", { name: "Launch demo", exact: true });
	await card.click();
	await expect(library).toHaveCount(0);

	await expect(editor.getByRole("button", { name: "Rename project" })).toHaveText("Launch demo");
	await expect(timelineClips(editor)).toHaveCount(1);
	await expect(editor.locator('[data-variant="zoom"]')).toHaveCount(1);
	await editor.getByRole("radio", { name: "Look", exact: true }).click();
	await expect(editor.getByRole("slider", { name: "Padding", exact: true })).toHaveValue("25");
});
