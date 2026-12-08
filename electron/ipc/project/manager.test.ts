import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("local media path policy", () => {
	let tempRoot: string;
	let appDataPath: string;
	let userDataPath: string;
	let tempPath: string;
	let appPath: string;

	beforeEach(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-media-policy-"));
		appDataPath = path.join(tempRoot, "AppData");
		userDataPath = path.join(tempRoot, "UserData");
		tempPath = path.join(tempRoot, "Temp");
		appPath = path.join(tempRoot, "App");

		await Promise.all(
			[appDataPath, userDataPath, tempPath, appPath].map((dirPath) =>
				fs.mkdir(dirPath, { recursive: true }),
			),
		);

		vi.resetModules();
		vi.doMock("electron", () => ({
			app: {
				isPackaged: false,
				getAppPath: () => appPath,
				getPath: (name: string) => {
					if (name === "appData") return appDataPath;
					if (name === "userData") return userDataPath;
					if (name === "temp") return tempPath;
					return tempRoot;
				},
				setPath: () => undefined,
			},
		}));
	});

	afterEach(async () => {
		vi.resetModules();
		vi.doUnmock("electron");
		vi.doUnmock("../../mediaProtocol");
		vi.doUnmock("./firstFrameThumbnail");
		if (tempRoot) {
			await fs.rm(tempRoot, { recursive: true, force: true });
		}
	});

	it("preserves audio and webcam preferences when changing the recordings directory", async () => {
		const { RECORDINGS_SETTINGS_FILE } = await import("../../ipcCore/constants");
		const { createRecordingPreferencesStore } = await import(
			"../settings/recordingPreferencesStore"
		);
		const { persistRecordingsDirectorySetting } = await import("./manager");
		const store = createRecordingPreferencesStore(RECORDINGS_SETTINGS_FILE);
		await store.update({ microphoneEnabled: true, webcamEnabled: true });
		const destination = path.join(tempRoot, "new-recordings");
		await Promise.all([
			persistRecordingsDirectorySetting(destination),
			store.update({ microphoneDeviceId: "usb-mic", systemAudioEnabled: true }),
		]);
		await expect(store.read()).resolves.toEqual({
			microphoneEnabled: true,
			webcamEnabled: true,
			microphoneDeviceId: "usb-mic",
			systemAudioEnabled: true,
			recordingsDir: path.resolve(destination),
		});
	});

	it.each([
		"macOS",
		"Windows",
	])("relinks missing %s media next to the project file", async (platform) => {
		const manager = await import("./manager");
		const projectDir = path.join(tempRoot, "moved");
		await fs.mkdir(projectDir, { recursive: true });
		await fs.writeFile(path.join(projectDir, "recording-1.mp4"), "video");
		await fs.writeFile(path.join(projectDir, "recording-1-webcam.mp4"), "webcam");
		const projectPath = path.join(projectDir, "demo.framelo");
		const project = {
			version: 1,
			videoPath:
				platform === "macOS"
					? "/Users/Old Name/recordings/recording-1.mp4"
					: "C:\\Users\\Old Name\\recordings\\recording-1.mp4",
			editor: {
				webcam: {
					sourcePath:
						platform === "macOS"
							? "/Users/Old Name/recordings/recording-1-webcam.mp4"
							: "C:\\Users\\Old Name\\recordings\\recording-1-webcam.mp4",
				},
			},
		};
		await fs.writeFile(projectPath, JSON.stringify(project));

		const missing = await manager.resolveProjectMediaSources(project);
		expect(missing.success).toBe(false);

		const loaded = await manager.loadProjectFromPath(projectPath);
		expect(loaded.success).toBe(true);
		const loadedProject = loaded.project as typeof project;
		expect(loadedProject.videoPath).toBe(path.join(projectDir, "recording-1.mp4"));
		expect(loadedProject.editor.webcam.sourcePath).toBe(
			path.join(projectDir, "recording-1-webcam.mp4"),
		);
	});

	it("reads library previews without switching the active project and rejects unknown projects", async () => {
		vi.doMock("../../mediaProtocol", () => ({
			buildMediaUrl: (file: string) =>
				`framelo-media://local/video?path=${encodeURIComponent(file)}`,
		}));
		const manager = await import("./manager");
		const library = await import("./projectLibrary");
		const state = await import("../../ipcCore/state");
		const source = path.join(tempRoot, "video.mp4");
		await fs.writeFile(source, "video");
		const projectsDir = await manager.getProjectsDir();
		const projectPath = path.join(projectsDir, "preview.framelo");
		await fs.writeFile(
			projectPath,
			JSON.stringify({ version: 1, videoPath: source, editor: {} }),
		);
		state.setCurrentProjectPath("active.framelo");
		state.setCurrentVideoPath("active.mp4");
		const result = await library.readProjectPreview(projectPath);
		expect(result.videoUrl).toContain(encodeURIComponent(source));
		expect(result.webcamUrl).toBeNull();
		expect(state.ipcState.currentProjectPath).toBe("active.framelo");
		expect(state.ipcState.currentVideoPath).toBe("active.mp4");
		await expect(
			library.readProjectPreview(path.join(tempRoot, "unknown.framelo")),
		).rejects.toThrow("not in the library");
	});

	it("lists .frame and legacy .framelo projects but not the files written next to them", async () => {
		vi.doMock("./firstFrameThumbnail", () => ({
			createProjectFirstFrameThumbnail: vi.fn().mockResolvedValue(null),
		}));
		const manager = await import("./manager");
		const library = await import("./projectLibrary");
		const projectsDir = await manager.getProjectsDir();
		const project = JSON.stringify({ version: 1, videoPath: "/v.mp4", editor: {} });
		for (const name of [
			"New.frame",
			"Old.framelo",
			"Shouty.FRAMELO",
			"New.frame.preview.png",
			"New.frame.bak",
			"recording-1.framelo-capture.json",
			"notes.json",
			".frame",
		]) {
			await fs.writeFile(path.join(projectsDir, name), project);
		}
		await fs.mkdir(path.join(projectsDir, "Folder.frame"));
		const elsewhere = path.join(tempRoot, "Elsewhere.framelo");
		await fs.writeFile(elsewhere, project);
		await manager.rememberRecentProject(elsewhere);

		const { entries } = await library.listProjectLibraryEntries();
		expect(entries.map((entry) => entry.name).sort()).toEqual([
			"Elsewhere",
			"New",
			"Old",
			"Shouty",
		]);
		expect(entries.find((entry) => entry.name === "Elsewhere")?.isInProjectsDirectory).toBe(
			false,
		);
		expect(entries.find((entry) => entry.name === "New")?.path).toBe(
			path.join(projectsDir, "New.frame"),
		);
	});

	it("rejects existing media files outside allowed directories until they are approved", async () => {
		const downloadsPath = path.join(tempRoot, "Downloads");
		const exportPath = path.join(downloadsPath, "export-test.mp4");
		await fs.mkdir(downloadsPath, { recursive: true });
		await fs.writeFile(exportPath, "test-video");

		const { isAllowedLocalMediaPath, rememberApprovedLocalReadPath } = await import(
			"./manager"
		);

		await expect(isAllowedLocalMediaPath(exportPath)).resolves.toBe(false);

		await rememberApprovedLocalReadPath(exportPath);

		await expect(isAllowedLocalMediaPath(exportPath)).resolves.toBe(true);
	});

	it("rejects missing media files outside the allowed directories", async () => {
		const missingPath = path.join(tempRoot, "Downloads", "missing.mp4");
		const { isAllowedLocalMediaPath } = await import("./manager");

		await expect(isAllowedLocalMediaPath(missingPath)).resolves.toBe(false);
	});

	it("allows approved media paths before the file exists", async () => {
		const pendingExportPath = path.join(tempRoot, "Downloads", "pending-export.mp4");
		const { isAllowedLocalMediaPath, rememberApprovedLocalReadPath } = await import(
			"./manager"
		);

		await rememberApprovedLocalReadPath(pendingExportPath);

		await expect(isAllowedLocalMediaPath(pendingExportPath)).resolves.toBe(true);
	});

	it("allows an export approved under a symlinked folder before and after it is written", async () => {
		const realExportsPath = path.join(tempRoot, "RealExports");
		const linkedExportsPath = path.join(tempRoot, "Exports");
		await fs.mkdir(realExportsPath, { recursive: true });
		await fs.symlink(realExportsPath, linkedExportsPath);
		const pendingExportPath = path.join(linkedExportsPath, "pending.mp4");
		const writtenExportPath = path.join(linkedExportsPath, "written.mp4");
		await fs.writeFile(writtenExportPath, "test-video");

		const { approveUserPath } = await import("../../ipcCore/utils");
		const { isAllowedLocalMediaPath } = await import("./manager");

		approveUserPath(pendingExportPath);
		approveUserPath(writtenExportPath);
		await fs.writeFile(pendingExportPath, "test-video");

		for (const exportPath of [pendingExportPath, writtenExportPath]) {
			await expect(isAllowedLocalMediaPath(exportPath)).resolves.toBe(true);
			await expect(isAllowedLocalMediaPath(await fs.realpath(exportPath))).resolves.toBe(
				true,
			);
		}
	});

	it("approves media-server access for approved external files resolved through the URL policy", async () => {
		const downloadsPath = path.join(tempRoot, "Downloads");
		const videoPath = path.join(downloadsPath, "external-video.mp4");
		await fs.mkdir(downloadsPath, { recursive: true });
		await fs.writeFile(videoPath, "test-video");
		const resolvedVideoPath = await fs.realpath(videoPath);

		const { resolveApprovedLocalMediaPath, rememberApprovedLocalReadPath } = await import(
			"./manager"
		);
		const { isAllowedMediaPath } = await import("../../mediaProtocol");

		// Unapproved external paths are rejected before they ever reach the media server.
		expect(isAllowedMediaPath(videoPath)).toBe(false);
		await expect(resolveApprovedLocalMediaPath(videoPath)).resolves.toBeNull();

		// Once the user opts in (via dialog/export/etc.) the path is approved.
		await rememberApprovedLocalReadPath(videoPath);

		await expect(resolveApprovedLocalMediaPath(videoPath)).resolves.toBe(resolvedVideoPath);
		expect(isAllowedMediaPath(videoPath)).toBe(true);
	});

	it("rejects existing non-media files when resolving local media URLs", async () => {
		const downloadsPath = path.join(tempRoot, "Downloads");
		const textPath = path.join(downloadsPath, "notes.txt");
		await fs.mkdir(downloadsPath, { recursive: true });
		await fs.writeFile(textPath, "not media");

		const { resolveApprovedLocalMediaPath } = await import("./manager");
		const { isAllowedMediaPath } = await import("../../mediaProtocol");

		await expect(resolveApprovedLocalMediaPath(textPath)).resolves.toBeNull();
		expect(isAllowedMediaPath(textPath)).toBe(false);
	});

	it("rejects symlinks under allowed prefixes that point outside the allowlist", async () => {
		const outsideTarget = path.join(tempRoot, "outside-secret.mp4");
		const symlinkInsideUserData = path.join(userDataPath, "shortcut-to-secret.mp4");
		await fs.writeFile(outsideTarget, "secret-bytes");

		await fs.symlink(outsideTarget, symlinkInsideUserData);

		const { isAllowedLocalMediaPath, resolveApprovedLocalMediaPath } = await import(
			"./manager"
		);

		await expect(isAllowedLocalMediaPath(symlinkInsideUserData)).resolves.toBe(false);
		await expect(resolveApprovedLocalMediaPath(symlinkInsideUserData)).resolves.toBeNull();
	});

	it("generates a missing project poster once and keeps it cached", async () => {
		const png = Buffer.alloc(24);
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
		png.writeUInt32BE(640, 16);
		png.writeUInt32BE(480, 20);
		const generate = vi.fn().mockResolvedValue(png);
		vi.doMock("./firstFrameThumbnail", () => ({ createProjectFirstFrameThumbnail: generate }));
		const manager = await import("./manager");
		const library = await import("./projectLibrary");
		const source = path.join(tempRoot, "source.mp4");
		const projectPath = path.join(tempRoot, "test.framelo");
		await fs.writeFile(source, "video");
		await fs.writeFile(
			projectPath,
			JSON.stringify({ version: 2, videoPath: source, editor: {} }),
		);
		const before = await fs.readFile(projectPath, "utf8");
		const entry = await library.buildProjectLibraryEntry(projectPath, tempRoot);
		expect(entry?.thumbnailPath).toBeNull();
		await library.refreshProjectThumbnail(projectPath, await fs.stat(projectPath));
		expect((await library.buildProjectLibraryEntry(projectPath, tempRoot))?.thumbnailPath).toBe(
			manager.getProjectThumbnailPath(projectPath),
		);
		expect(generate).toHaveBeenCalledWith(source);
		await library.buildProjectLibraryEntry(projectPath, tempRoot);
		expect(generate).toHaveBeenCalledTimes(1);
		expect(await fs.readFile(projectPath, "utf8")).toBe(before);
	});

	it("preserves an existing project thumbnail when no replacement is provided", async () => {
		const projectPath = path.join(tempRoot, "Projects", "demo.framelo");
		const thumbnailDataUrl = `data:image/png;base64,${Buffer.from("png-thumbnail").toString("base64")}`;
		await fs.mkdir(path.dirname(projectPath), { recursive: true });

		const { getProjectThumbnailPath, saveProjectThumbnail } = await import("./manager");
		const thumbnailPath = getProjectThumbnailPath(projectPath);

		await saveProjectThumbnail(projectPath, thumbnailDataUrl);
		await saveProjectThumbnail(projectPath, undefined);

		await expect(fs.readFile(thumbnailPath, "utf8")).resolves.toBe("png-thumbnail");
	});

	it("loads project files that start with a UTF-8 byte order mark", async () => {
		const videoPath = path.join(tempPath, "recording.mp4");
		const projectPath = path.join(tempPath, "recording.framelo");
		await fs.writeFile(videoPath, "test-video");
		await fs.writeFile(
			projectPath,
			`\uFEFF${JSON.stringify({
				version: 1,
				videoPath,
				editor: {},
			})}`,
			"utf-8",
		);

		const { loadProjectFromPath } = await import("./manager");

		const result = await loadProjectFromPath(projectPath);
		expect(result.success).toBe(true);
		expect(result.path).toBe(projectPath);
		expect(result.project).toMatchObject({ videoPath });
	});

	it("opens a project without a project extension as untitled so saves never target it", async () => {
		const videoPath = path.join(tempPath, "recording.mp4");
		const projectPath = path.join(tempPath, "exported.json");
		await fs.writeFile(videoPath, "test-video");
		await fs.writeFile(projectPath, JSON.stringify({ version: 1, videoPath, editor: {} }));

		const { isTrustedProjectPath, loadProjectFromPath, loadRecentProjectPaths } = await import(
			"./manager"
		);

		const result = await loadProjectFromPath(projectPath);
		expect(result.success).toBe(true);
		expect(result.path).toBeUndefined();
		expect(result.project).toMatchObject({ videoPath });
		await expect(loadRecentProjectPaths()).resolves.not.toContain(projectPath);
		expect(isTrustedProjectPath(projectPath)).toBe(false);

		const framePath = path.join(tempPath, "saved.frame");
		await fs.writeFile(framePath, JSON.stringify({ version: 1, videoPath, editor: {} }));
		await loadProjectFromPath(framePath);
		await expect(loadRecentProjectPaths()).resolves.toContain(framePath);
		expect(isTrustedProjectPath(framePath)).toBe(true);
	});

	it("rejects invalid project payloads before approving media paths", async () => {
		const downloadsPath = path.join(tempRoot, "Downloads");
		const videoPath = path.join(downloadsPath, "recording.mp4");
		const projectPath = path.join(tempPath, "invalid.framelo");
		await fs.mkdir(downloadsPath, { recursive: true });
		await fs.writeFile(videoPath, "test-video");
		await fs.writeFile(
			projectPath,
			JSON.stringify({
				videoPath,
				editor: {},
			}),
			"utf-8",
		);

		const { loadProjectFromPath, resolveApprovedLocalMediaPath } = await import("./manager");

		const result = await loadProjectFromPath(projectPath);
		expect(result.success).toBe(false);
		expect(result.message).toBe("Invalid project file format");
		await expect(resolveApprovedLocalMediaPath(videoPath)).resolves.toBeNull();
	});

	it("approves editor audioRegions audioPath entries when loading a project", async () => {
		const downloadsPath = path.join(tempRoot, "Downloads");
		const videoPath = path.join(tempPath, "recording.mp4");
		const audioPath = path.join(downloadsPath, "music.ogg");
		const projectPath = path.join(tempPath, "recording.framelo");
		await fs.mkdir(downloadsPath, { recursive: true });
		await fs.writeFile(videoPath, "test-video");
		await fs.writeFile(audioPath, "test-audio");
		await fs.writeFile(
			projectPath,
			JSON.stringify({
				version: 1,
				videoPath,
				editor: {
					audioRegions: [{ id: "a1", startMs: 0, endMs: 1000, audioPath, volume: 1 }],
				},
			}),
			"utf-8",
		);

		const { loadProjectFromPath, resolveApprovedLocalMediaPath } = await import("./manager");
		const resolvedAudioPath = await fs.realpath(audioPath);

		const result = await loadProjectFromPath(projectPath);
		expect(result.success).toBe(true);
		await expect(resolveApprovedLocalMediaPath(audioPath)).resolves.toBe(resolvedAudioPath);
	});
	it("returns a library entry while a thumbnail decode is still pending", async () => {
		let release!: (data: Buffer) => void;
		const pending = new Promise<Buffer>((resolve) => {
			release = resolve;
		});
		const generate = vi.fn(() => pending);
		vi.doMock("./firstFrameThumbnail", () => ({ createProjectFirstFrameThumbnail: generate }));
		const library = await import("./projectLibrary");
		const source = path.join(tempRoot, "slow.mp4");
		const projectPath = path.join(tempRoot, "slow.framelo");
		await fs.writeFile(source, "video");
		await fs.writeFile(
			projectPath,
			JSON.stringify({ version: 2, videoPath: source, editor: {} }),
		);
		const ready = vi.fn();
		const entry = await library.buildProjectLibraryEntry(projectPath, tempRoot, ready);
		expect(entry?.path).toBe(projectPath);
		expect(entry?.thumbnailPath).toBeNull();
		const task = library.refreshProjectThumbnail(projectPath, await fs.stat(projectPath));
		expect(ready).not.toHaveBeenCalled();
		release(Buffer.from("fixture thumbnail"));
		await task;
		expect(generate).toHaveBeenCalledTimes(1);
		expect(ready).toHaveBeenCalledWith(expect.objectContaining({ path: projectPath }));
	});

	it("replaces a thumbnail symlink without overwriting its target", async () => {
		vi.doMock("./firstFrameThumbnail", () => ({
			createProjectFirstFrameThumbnail: vi.fn().mockResolvedValue(Buffer.from("new poster")),
		}));
		const manager = await import("./manager");
		const library = await import("./projectLibrary");
		const source = path.join(tempRoot, "source.mp4");
		const projectPath = path.join(tempRoot, "linked.framelo");
		const target = path.join(tempRoot, "private.txt");
		await fs.writeFile(source, "video");
		await fs.writeFile(
			projectPath,
			JSON.stringify({ version: 2, videoPath: source, editor: {} }),
		);
		await fs.writeFile(target, "must remain intact");
		const thumbnail = manager.getProjectThumbnailPath(projectPath);
		try {
			await fs.symlink(target, thumbnail);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "EPERM") return;
			throw error;
		}
		await library.refreshProjectThumbnail(projectPath, await fs.stat(projectPath));
		expect(await fs.readFile(target, "utf8")).toBe("must remain intact");
		expect((await fs.lstat(thumbnail)).isSymbolicLink()).toBe(false);
		expect(await fs.readFile(thumbnail, "utf8")).toBe("new poster");
	});

	it("discards a thumbnail when the project changes during decoding", async () => {
		let release!: (data: Buffer) => void;
		const pending = new Promise<Buffer>((resolve) => {
			release = resolve;
		});
		const generate = vi.fn(() => pending);
		vi.doMock("./firstFrameThumbnail", () => ({ createProjectFirstFrameThumbnail: generate }));
		const manager = await import("./manager");
		const library = await import("./projectLibrary");
		const source = path.join(tempRoot, "source.mp4");
		const projectPath = path.join(tempRoot, "edited.framelo");
		await fs.writeFile(source, "video");
		await fs.writeFile(
			projectPath,
			JSON.stringify({ version: 2, videoPath: source, editor: {} }),
		);
		const task = library.refreshProjectThumbnail(projectPath, await fs.stat(projectPath));
		await vi.waitFor(() => expect(generate).toHaveBeenCalled());
		await fs.appendFile(projectPath, " ");
		release(Buffer.from("obsolete poster"));
		expect(await task).toBeNull();
		await expect(fs.stat(manager.getProjectThumbnailPath(projectPath))).rejects.toMatchObject({
			code: "ENOENT",
		});
	});
});
