/**
 * Projects handed over by macOS while Framelo runs: a `.frame` double-clicked in Finder
 * (`open-file`) or passed to a second launch on the command line (`second-instance`).
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	expect,
	type Page,
	saveStatus,
	test,
	timelineClips,
	writeClip,
} from "./fixtures";
import type { FrameloApp } from "./support/app";
import { writeProject } from "./support/projects";

/** Finder hands Framelo a file it double-clicked. */
async function openFromFinder(app: FrameloApp, filePath: string) {
	await app.electron.evaluate(({ app: electronApp }, target) => {
		electronApp.emit("open-file", { preventDefault: () => undefined }, target);
	}, filePath);
}

/** A second `Framelo <args>` started in `workingDirectory` hands its arguments over. */
async function launchAgainWith(app: FrameloApp, args: string[], workingDirectory: string) {
	await app.electron.evaluate(
		({ app: electronApp }, [commandLine, cwd]) => {
			electronApp.emit("second-instance", {}, commandLine, cwd);
		},
		[["/Applications/Framelo.app/Contents/MacOS/Framelo", ...args], workingDirectory] as const,
	);
}

function projectName(editor: Page) {
	return editor.getByRole("button", { name: "Rename project" });
}

test("a project moved with its media opens from Finder relinked, and a second launch opens another on the same recording", async ({
	launch,
	profile,
}) => {
	// The folder was moved from an external drive: the project still names the old paths.
	const folder = path.join(profile.mediaDir, "Client work");
	await fs.mkdir(folder, { recursive: true });
	const video = path.join(folder, "Demo.mp4");
	await writeClip(video, { seconds: 2 });
	await writeClip(path.join(folder, "Demo webcam.mp4"), { seconds: 2, width: 640, height: 480 });
	const moved = await writeProject(
		path.join(folder, "Moved demo.frame"),
		"/Volumes/Old drive/Demo.mp4",
		{ webcam: { enabled: true, sourcePath: "/Volumes/Old drive/Demo webcam.mp4" } },
	);
	await writeProject(path.join(folder, "Second take.frame"), video, {});

	const app = await launch();
	const editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);

	await openFromFinder(app, moved);
	await expect(projectName(editor)).toHaveText("Moved demo");
	await expect(timelineClips(editor)).toHaveCount(1);
	await expect(saveStatus(editor)).toContainText("0:02");
	// The preview plays the relinked webcam file, not the stale path.
	await expect
		.poll(() =>
			editor.evaluate(() =>
				[...document.querySelectorAll("video")].map((element) =>
					decodeURIComponent(element.src),
				),
			),
		)
		.toContainEqual(expect.stringContaining("Client work/Demo webcam.mp4"));

	// `Framelo "Second take.frame"` from a terminal in the project's folder. Regression: a project
	// on the recording already open kept the old video element, which never loaded again, so the
	// editor showed no duration and an empty timeline.
	await launchAgainWith(app, ["--no-sandbox", "Second take.frame"], folder);
	await expect(projectName(editor)).toHaveText("Second take");
	await expect(timelineClips(editor)).toHaveCount(1);
	await expect(saveStatus(editor)).toContainText("0:02");
});

test("with no editor open, a broken project from Finder is explained and a good one opens a new editor", async ({
	launch,
	profile,
}) => {
	const video = path.join(profile.mediaDir, "Demo.mp4");
	await writeClip(video, { seconds: 2 });
	const good = await writeProject(path.join(profile.mediaDir, "Good.frame"), video, {});
	const broken = path.join(profile.mediaDir, "Broken.frame");
	await fs.writeFile(broken, "{ not json");
	const missingVideo = await writeProject(
		path.join(profile.mediaDir, "Lost video.frame"),
		path.join(profile.mediaDir, "Gone.mp4"),
		{},
	);

	const app = await launch();
	const first = await app.window("editor");
	await dismissPermissionsOnboarding(first);
	await app.electron.evaluate(({ BrowserWindow }) => {
		for (const window of BrowserWindow.getAllWindows()) {
			if (window.webContents.getURL().includes("windowType=editor")) window.destroy();
		}
	});
	await expect.poll(() => first.isClosed()).toBe(true);
	await app.stubMessageBox(0);

	// One at a time: opens that arrive while one is in progress collapse to the latest
	// (projectFileOpen.ts), so each waits for the previous one's message.
	const failures = [broken, missingVideo, path.join(profile.mediaDir, "Deleted.frame")];
	for (const [index, file] of failures.entries()) {
		await openFromFinder(app, file);
		await expect
			.poll(() => app.messageBoxTitles())
			.toEqual(Array(index + 1).fill("Could not open project"));
	}

	await openFromFinder(app, good);
	const editor = await app.window("editor");
	await expect(projectName(editor)).toHaveText("Good");
	await expect(timelineClips(editor)).toHaveCount(1);
});
