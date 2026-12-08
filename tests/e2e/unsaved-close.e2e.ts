import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	expect,
	importVideo,
	listFiles,
	saveStatus,
	test,
} from "./fixtures";
import type { FrameloApp } from "./support/app";

/** Closes the editor window the way its close button does. */
async function closeEditorWindow(app: FrameloApp) {
	await app.electron.evaluate(({ BrowserWindow }) => {
		BrowserWindow.getAllWindows()
			.find((window) => window.webContents.getURL().includes("windowType=editor"))
			?.close();
	});
}

test("closing the editor saves its changes first, and a failed save asks before they're lost", async ({
	launch,
	profile,
}) => {
	test.setTimeout(120_000);
	const video = await profile.addMedia("clip-4s-720p.mp4");
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);
	await expect(saveStatus(editor)).toHaveText(/^Saved/);
	const [projectFile] = (await listFiles(profile.projectsDir)).filter((file) =>
		file.endsWith(".frame"),
	);

	// The projects folder can't be written: the edit stays unsaved.
	await fs.chmod(profile.projectsDir, 0o555);
	try {
		await editor.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
		await expect(editor.locator('[data-variant="zoom"]')).toHaveCount(1);
		await expect(saveStatus(editor)).toHaveText(/^Unsaved changes/);

		// Closing tries to save, fails and asks; Cancel keeps the editor open.
		await app.stubMessageBox(1);
		await closeEditorWindow(app);
		await expect.poll(() => app.messageBoxTitles()).toEqual(["Project could not be saved"]);
		expect(editor.isClosed()).toBe(false);
		await expect(editor.locator('[data-variant="zoom"]')).toHaveCount(1);
	} finally {
		await fs.chmod(profile.projectsDir, 0o755);
	}

	// With the folder writable again, closing saves the edit and closes.
	await app.stubMessageBox(1);
	await closeEditorWindow(app);
	await expect.poll(() => editor.isClosed()).toBe(true);
	expect(await app.messageBoxTitles()).toEqual([]);
	const project = JSON.parse(await fs.readFile(projectFile, "utf8"));
	expect(project.editor.zoomRegions).toHaveLength(1);
});
