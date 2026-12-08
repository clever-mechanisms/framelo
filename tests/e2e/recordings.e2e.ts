import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	exists,
	expect,
	exportTo,
	importVideo,
	openExportSheet,
	type Page,
	probeVideo,
	test,
	timelineClips,
	writeClip,
} from "./fixtures";

function recordingsPanel(editor: Page) {
	return editor.getByRole("complementary", { name: "Recordings" });
}

test("a recording dragged from the Recordings panel joins the edit, and recordings move to the Trash", async ({
	launch,
	profile,
}) => {
	test.setTimeout(180_000);
	await fs.mkdir(profile.recordingsDir, { recursive: true });
	const intro = path.join(profile.recordingsDir, "Intro.mp4");
	const outro = path.join(profile.recordingsDir, "Outro.mp4");
	await writeClip(intro, { seconds: 2, toneHz: 440 });
	await writeClip(outro, { seconds: 1, width: 1920, height: 1080, toneHz: 660 });
	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);
	await importVideo(app, editor, intro);

	await editor.getByRole("button", { name: "Recordings", exact: true }).click();
	const panel = recordingsPanel(editor);
	const outroCard = panel.locator('[data-recording-path$="/Outro.mp4"]');
	await expect(outroCard).toBeVisible();

	// Dropping a recording at the start of the clip puts it first: one 3 s sequence.
	await outroCard.dragTo(timelineClips(editor).first(), { targetPosition: { x: 5, y: 15 } });
	await expect(timelineClips(editor)).toHaveCount(2);
	const output = path.join(profile.exportsDir, "Sequence.mp4");
	await exportTo(app, await openExportSheet(editor), output);
	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ width: 1280, height: 720, hasAudio: true });
	expect(result.durationSec).toBeCloseTo(3, 0);

	// Moving a recording to the Trash can be undone until the app quits.
	await expect(panel).toBeVisible();
	await outroCard.locator('[data-slot="checkbox-control"]').click();
	await panel
		.getByRole("button", { name: "Move selected recordings to Trash", exact: true })
		.click();
	await expect(outroCard).toHaveCount(0);
	await expect.poll(() => exists(outro)).toBe(false);
	await editor.keyboard.press("Meta+z");
	await expect(outroCard).toBeVisible();
	await expect.poll(() => exists(outro)).toBe(true);
});
