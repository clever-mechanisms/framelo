import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	expect,
	importVideo,
	type Page,
	test,
	writeClip,
} from "./fixtures";

function preferences(editor: Page) {
	return editor.getByRole("dialog", { name: "Projects dashboard" });
}

/** Preferences ▸ Recording, from the Library's Preferences button. */
async function openRecordingPreferences(editor: Page) {
	await preferences(editor).getByRole("button", { name: "Preferences", exact: true }).click();
	await preferences(editor).getByRole("button", { name: "Recording", exact: true }).click();
}

test("a recordings folder picked in Preferences is where the Recordings panel looks, after a relaunch too", async ({
	launch,
	profile,
}) => {
	test.setTimeout(120_000);
	const folder = path.join(profile.mediaDir, "Screen recordings");
	await fs.mkdir(folder, { recursive: true });
	await writeClip(path.join(folder, "Standup.mp4"), { seconds: 1 });
	// The app shows the default folder resolved (/private/var/… for the temp profile).
	const defaultFolder = path.join(await fs.realpath(profile.userDataDir), "recordings");
	let app = await launch();
	let editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await openRecordingPreferences(editor);
	await expect(preferences(editor).getByText(defaultFolder, { exact: true })).toBeVisible();
	// Show in Finder is answered by Finder (stubbed for the run).
	await preferences(editor).getByRole("button", { name: "Show in Finder", exact: true }).click();

	// A dismissed folder picker keeps the folder.
	await app.electron.evaluate(({ dialog }) => {
		dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as never;
	});
	const change = preferences(editor).getByRole("button", { name: "Change…", exact: true });
	await change.click();
	await expect(preferences(editor).getByText(defaultFolder, { exact: true })).toBeVisible();
	await app.stubOpenDialog([folder]);
	await change.click();
	await expect(preferences(editor).getByText(folder, { exact: true })).toBeVisible();

	await app.close();
	app = await launch();
	editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, await profile.addMedia("clip-4s-720p.mp4"));
	await editor.getByRole("button", { name: "Recordings", exact: true }).click();
	await expect(
		editor
			.getByRole("complementary", { name: "Recordings" })
			.locator('[data-recording-path$="/Standup.mp4"]'),
	).toBeVisible();
});
