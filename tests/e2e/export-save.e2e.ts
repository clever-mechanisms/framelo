import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	exists,
	expect,
	importVideo,
	openExportSheet,
	probeVideo,
	test,
} from "./fixtures";

test.setTimeout(180_000);

test("a dismissed or failed save keeps the export, and Save again replaces the old file", async ({
	launch,
	profile,
}) => {
	const video = await profile.addMedia("clip-4s-720p.mp4");
	const output = path.join(profile.exportsDir, "Demo.mp4");
	await fs.writeFile(output, "an older export");
	// A file where the save would need a folder: the save can't create it.
	const blocked = path.join(profile.exportsDir, "Not a folder");
	await fs.writeFile(blocked, "");
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, video);

	// The save window is dismissed: the rendered file waits for another try.
	await app.stubSaveDialog(null);
	const sheet = await openExportSheet(editor);
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	const saveAgain = sheet.getByRole("button", { name: "Save again", exact: true });
	await expect(saveAgain).toBeVisible({ timeout: 120_000 });
	await expect(sheet.getByText(/Save dialog canceled/)).toBeVisible();

	// The picked place can't be written: the error shows and the file still waits.
	await app.stubSaveDialog(path.join(blocked, "Demo.mp4"));
	await saveAgain.click();
	await expect(sheet.getByText("Failed to save exported video")).toBeVisible();
	await expect(saveAgain).toBeVisible();

	// Saving over the older export replaces it, without rendering again.
	await app.stubSaveDialog(output);
	await saveAgain.click();
	await sheet.getByRole("button", { name: "Show in Finder" }).click();
	await sheet.getByRole("button", { name: "Done", exact: true }).click();
	await expect(sheet).toHaveCount(0);
	await expect.poll(async () => (await fs.stat(output)).size).toBeGreaterThan(1000);
	expect(await probeVideo(output)).toMatchObject({ codec: "h264", width: 1280, height: 720 });
	expect(await exists(path.join(blocked, "Demo.mp4"))).toBe(false);
});
