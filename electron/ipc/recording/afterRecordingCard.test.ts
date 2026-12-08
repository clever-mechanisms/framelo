import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	root: "",
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	settings: {} as Record<string, unknown>,
	cardContents: { id: "card", isLoading: () => false, send: vi.fn() },
	cardOpen: false,
	trashed: [] as string[],
	/** Background audio mix calls and trash calls, in order. */
	events: [] as string[],
	finishMix: async (_videoPath: string): Promise<string | null> => null,
	approved: [] as Array<string | null>,
	libraryChanged: 0,
	hud: null as null | {
		closed: Array<() => void>;
		once: (event: string, listener: () => void) => void;
		removeListener: (event: string, listener: () => void) => void;
		isDestroyed: () => boolean;
	},
}));

function makeHud() {
	const hud = {
		closed: [] as Array<() => void>,
		once: (_event: string, listener: () => void) => hud.closed.push(listener),
		removeListener: (_event: string, listener: () => void) => {
			hud.closed = hud.closed.filter((entry) => entry !== listener);
		},
		isDestroyed: () => false,
	};
	return hud;
}

vi.mock("electron", () => ({
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(channel, handler),
	},
	shell: {
		trashItem: vi.fn(async (file: string) => {
			mocks.trashed.push(file);
			mocks.events.push(`trash ${path.basename(file)}`);
			await fs.rm(file);
		}),
		openPath: vi.fn(async () => ""),
		showItemInFolder: vi.fn(),
	},
	clipboard: { writeBuffer: vi.fn() },
}));
vi.mock("../../appSettingsStore", () => ({
	readAppSetting: (key: string) => mocks.settings[key] ?? null,
}));
vi.mock("../../mediaProtocol", async () => {
	const { buildLocalMediaUrl } = await import("../../../src/lib/localMediaUrl");
	return { buildMediaUrl: (file: string) => buildLocalMediaUrl(path.resolve(file)) };
});
vi.mock("./backgroundAudioMix", () => ({
	backgroundAudioMixer: {
		finish: vi.fn(async (videoPath: string) => {
			mocks.events.push(`finish ${path.basename(videoPath)}`);
			return mocks.finishMix(videoPath);
		}),
		discard: vi.fn(async (videoPath: string) => {
			mocks.events.push(`discard ${path.basename(videoPath)}`);
		}),
	},
}));
vi.mock("../../windows", () => ({
	showAfterRecordingCardWindow: vi.fn(() => {
		mocks.cardOpen = true;
		return { webContents: mocks.cardContents };
	}),
	getAfterRecordingCardWindow: () =>
		mocks.cardOpen ? { webContents: mocks.cardContents } : null,
	closeAfterRecordingCardWindow: vi.fn(() => {
		mocks.cardOpen = false;
	}),
}));
vi.mock("../../hudOverlayState", () => ({ getHudOverlayWindow: () => mocks.hud }));
vi.mock("./events", () => ({
	emitRecordingLibraryChanged: () => {
		mocks.libraryChanged++;
	},
}));
vi.mock("../project/manager", () => ({
	rememberApprovedLocalReadPath: async (file: string | null) => {
		mocks.approved.push(file);
	},
}));
vi.mock("../../ipcCore/utils", () => ({
	getRecordingsDir: async () => mocks.root,
	normalizeVideoSourcePath: (file: string | null) => file,
}));

import { shell } from "electron";
import { AFTER_RECORDING_SETTING } from "../../../src/lib/afterRecording";
import * as state from "../../ipcCore/state";
import * as windows from "../../windows";
import { registerAfterRecordingCardHandlers, trashRecordingBundle } from "./afterRecordingCard";

const openEditor = vi.fn();
registerAfterRecordingCardHandlers({ openEditor });

const fromCard = { sender: mocks.cardContents };
const invoke = (channel: string, event: unknown = {}, ...args: unknown[]) =>
	mocks.handlers.get(channel)?.(event, ...args) as Promise<unknown>;

async function touch(name: string, bytes = 1) {
	const file = path.join(mocks.root, name);
	await fs.writeFile(file, Buffer.alloc(bytes));
	return file;
}

async function finishRecording(videoName = "recording-1.mp4", webcamPath: string | null = null) {
	const videoPath = await touch(videoName, 2048);
	state.setCurrentVideoPath(videoPath);
	state.setCurrentRecordingSession({ videoPath, webcamPath, timeOffsetMs: 40 });
	return { videoPath, result: await invoke("recording-finished") };
}

beforeEach(async () => {
	mocks.root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "framelo-card-")));
	mocks.settings = {};
	mocks.cardOpen = false;
	mocks.trashed = [];
	mocks.events = [];
	mocks.finishMix = async () => null;
	mocks.approved = [];
	mocks.libraryChanged = 0;
	mocks.hud = null;
	vi.clearAllMocks();
	state.setCurrentVideoPath(null);
	state.setCurrentRecordingSession(null);
	state.setCurrentProjectPath(null);
});

afterEach(async () => {
	await fs.rm(mocks.root, { recursive: true, force: true });
});

describe("recording-finished", () => {
	it("opens the editor by default, like before the setting existed", async () => {
		const { result } = await finishRecording();
		expect(result).toEqual({ view: "editor" });
		expect(openEditor).toHaveBeenCalledTimes(1);
		expect(windows.showAfterRecordingCardWindow).not.toHaveBeenCalled();
	});

	it("shows the card when Preferences opt into it", async () => {
		mocks.settings[AFTER_RECORDING_SETTING] = "showCard";
		const { videoPath, result } = await finishRecording();
		expect(result).toEqual({ view: "card" });
		expect(openEditor).not.toHaveBeenCalled();
		expect(mocks.approved).toContain(videoPath);
		expect(await invoke("after-recording-card:get")).toEqual({
			id: expect.any(Number),
			fileName: "recording-1.mp4",
			mediaUrl: `framelo-media://local/video?path=${encodeURIComponent(videoPath)}`,
			bytes: 2048,
		});
		// An already loaded card window gets the new recording pushed.
		expect(mocks.cardContents.send).toHaveBeenCalledWith(
			"after-recording-card-changed",
			expect.objectContaining({ fileName: "recording-1.mp4" }),
		);
	});

	it("falls back to the editor when the recording file is missing", async () => {
		mocks.settings[AFTER_RECORDING_SETTING] = "showCard";
		const videoPath = path.join(mocks.root, "missing.mp4");
		state.setCurrentRecordingSession({ videoPath });
		expect(await invoke("recording-finished")).toEqual({ view: "editor" });
		expect(openEditor).toHaveBeenCalledTimes(1);
	});
});

describe("after-recording-card:action", () => {
	beforeEach(() => {
		mocks.settings[AFTER_RECORDING_SETTING] = "showCard";
	});

	it("only answers the card window and known actions", async () => {
		await finishRecording();
		expect(await invoke("after-recording-card:action", { sender: {} }, "delete")).toEqual({
			success: false,
			error: "failed",
		});
		expect(await invoke("after-recording-card:action", fromCard, "export")).toEqual({
			success: false,
			error: "failed",
		});
		expect(mocks.trashed).toEqual([]);
	});

	it("Edit reopens the card's recording even after another one replaced the session", async () => {
		const { videoPath } = await finishRecording();
		state.setCurrentVideoPath("/elsewhere/other.mp4");
		state.setCurrentRecordingSession({ videoPath: "/elsewhere/other.mp4" });
		state.setCurrentProjectPath("/elsewhere/project.framelo");
		expect(await invoke("after-recording-card:action", fromCard, "edit")).toEqual({
			success: true,
		});
		expect(state.ipcState.currentVideoPath).toBe(videoPath);
		expect(state.ipcState.currentRecordingSession).toEqual({
			videoPath,
			webcamPath: null,
			timeOffsetMs: 40,
		});
		expect(state.ipcState.currentProjectPath).toBeNull();
		expect(openEditor).toHaveBeenCalledTimes(1);
		expect(windows.closeAfterRecordingCardWindow).toHaveBeenCalled();
		expect(await invoke("after-recording-card:get")).toBeNull();
	});

	it("Open and Reveal act on the recording and keep the card", async () => {
		const { videoPath } = await finishRecording();
		await invoke("after-recording-card:action", fromCard, "open");
		await invoke("after-recording-card:action", fromCard, "reveal");
		expect(shell.openPath).toHaveBeenCalledWith(videoPath);
		expect(shell.showItemInFolder).toHaveBeenCalledWith(videoPath);
		expect(mocks.cardOpen).toBe(true);
	});

	it("Copy, Open and Reveal put the background audio mix in place first", async () => {
		const { videoPath } = await finishRecording();
		// The mix replaces the video with a bigger file (system + microphone audio).
		mocks.finishMix = async (file) => {
			await fs.writeFile(file, Buffer.alloc(3072));
			return "published";
		};
		vi.mocked(shell.openPath).mockImplementationOnce(async (file) => {
			mocks.events.push(`open ${path.basename(file)}`);
			return "";
		});
		await invoke("after-recording-card:action", fromCard, "open");
		expect(mocks.events).toEqual(["finish recording-1.mp4", "open recording-1.mp4"]);
		expect(mocks.cardContents.send).toHaveBeenLastCalledWith(
			"after-recording-card-changed",
			expect.objectContaining({ bytes: 3072 }),
		);
		mocks.events = [];
		mocks.finishMix = async () => null;
		await invoke("after-recording-card:action", fromCard, "reveal");
		await invoke("after-recording-card:action", fromCard, "copy");
		expect(mocks.events).toEqual(["finish recording-1.mp4", "finish recording-1.mp4"]);
		expect(shell.showItemInFolder).toHaveBeenCalledWith(videoPath);
	});

	it("Delete stops the background audio mix before trashing anything", async () => {
		await touch("recording-1.mic.m4a");
		await finishRecording();
		expect(await invoke("after-recording-card:action", fromCard, "delete")).toEqual({
			success: true,
		});
		expect(mocks.events[0]).toBe("discard recording-1.mp4");
		expect(mocks.events.slice(1).sort()).toEqual([
			"trash recording-1.mic.m4a",
			"trash recording-1.mp4",
		]);
		expect(mocks.events.some((event) => event.startsWith("finish"))).toBe(false);
	});

	it("Close and Edit leave the background audio mix alone", async () => {
		await finishRecording();
		await invoke("after-recording-card:action", fromCard, "edit");
		expect(mocks.events).toEqual([]);
	});

	it("Close dismisses the card and leaves every file in place", async () => {
		const { videoPath } = await finishRecording();
		expect(await invoke("after-recording-card:action", fromCard, "close")).toEqual({
			success: true,
		});
		expect(mocks.cardOpen).toBe(false);
		await expect(fs.stat(videoPath)).resolves.toBeTruthy();
		expect(state.ipcState.currentVideoPath).toBe(videoPath);
	});

	it("Delete trashes the recording, all its sidecars and the session", async () => {
		const sidecars = await Promise.all(
			[
				"recording-1.mp4.cursor.json",
				"recording-1.mp4.keystrokes.json",
				"recording-1.mp4.webcam-ranges.json",
				"recording-1.system.m4a",
				"recording-1.mic.m4a",
				"recording-1.framelo-session.json",
				"recording-1.recording-diagnostics.json",
				"webcam-1700000000500.webm",
			].map((name) => touch(name)),
		);
		const neighbours = await Promise.all(
			["recording-12.mp4", "recording-12.mic.m4a", "project.framelo"].map((name) =>
				touch(name),
			),
		);
		const { videoPath } = await finishRecording(
			"recording-1.mp4",
			path.join(mocks.root, "webcam-1700000000500.webm"),
		);
		expect(await invoke("after-recording-card:action", fromCard, "delete")).toEqual({
			success: true,
		});
		expect([...mocks.trashed].sort()).toEqual([...sidecars, videoPath].sort());
		// The video goes last so a failure part-way leaves it for another try.
		expect(mocks.trashed.at(-1)).toBe(videoPath);
		for (const file of neighbours) await expect(fs.stat(file)).resolves.toBeTruthy();
		expect(state.ipcState.currentVideoPath).toBeNull();
		expect(state.ipcState.currentRecordingSession).toBeNull();
		expect(mocks.cardOpen).toBe(false);
	});

	it("Delete keeps a newer session that replaced the card's recording", async () => {
		await finishRecording();
		state.setCurrentRecordingSession({ videoPath: "/elsewhere/other.mp4" });
		await invoke("after-recording-card:action", fromCard, "delete");
		expect(state.ipcState.currentRecordingSession).toEqual({
			videoPath: "/elsewhere/other.mp4",
		});
	});

	it("reports a failed action without closing the card", async () => {
		await finishRecording();
		vi.mocked(shell.trashItem).mockRejectedValueOnce(new Error("Trash unavailable"));
		expect(await invoke("after-recording-card:action", fromCard, "delete")).toEqual({
			success: false,
			error: "failed",
		});
		expect(mocks.cardOpen).toBe(true);
	});

	it("answers with a code, never the technical message, so the card can localize it", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		try {
			await finishRecording();
			vi.mocked(shell.openPath).mockResolvedValueOnce("No application knows how to open it");
			expect(await invoke("after-recording-card:action", fromCard, "open")).toEqual({
				success: false,
				error: "failed",
			});
			// The detail is logged instead.
			expect(warn).toHaveBeenCalledWith(
				"[after-recording] open failed:",
				"No application knows how to open it",
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("reports a recording file that disappeared as missing", async () => {
		const { videoPath } = await finishRecording();
		await fs.rm(videoPath);
		for (const action of ["open", "copy", "reveal", "delete"]) {
			expect(await invoke("after-recording-card:action", fromCard, action)).toEqual({
				success: false,
				error: "missing",
			});
		}
		expect(shell.openPath).not.toHaveBeenCalled();
		expect(shell.showItemInFolder).not.toHaveBeenCalled();
		expect(mocks.cardOpen).toBe(true);
	});

	it("refuses to delete a recording outside the recordings folder", async () => {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-outside-"));
		try {
			const videoPath = path.join(outside, "clip.mp4");
			await fs.writeFile(videoPath, "x");
			state.setCurrentRecordingSession({ videoPath });
			await invoke("recording-finished");
			expect(await invoke("after-recording-card:action", fromCard, "delete")).toEqual({
				success: false,
				error: "outsideRecordings",
			});
			await expect(fs.stat(videoPath)).resolves.toBeTruthy();
		} finally {
			await fs.rm(outside, { recursive: true, force: true });
		}
	});

	it("answers with an error once the card is gone", async () => {
		await finishRecording();
		await invoke("after-recording-card:action", fromCard, "close");
		mocks.cardOpen = true; // a stale window that missed the close
		expect(await invoke("after-recording-card:action", fromCard, "open")).toEqual({
			success: false,
			error: "unavailable",
		});
	});
});

describe("Videos library refresh", () => {
	beforeEach(() => {
		mocks.settings[AFTER_RECORDING_SETTING] = "showCard";
	});

	it("tells every window when the card adds or deletes a recording", async () => {
		await finishRecording();
		// The new recording joins the library while Home stays as it was (often hidden).
		expect(mocks.libraryChanged).toBe(1);
		for (const action of ["open", "reveal", "copy"]) {
			await invoke("after-recording-card:action", fromCard, action);
		}
		expect(mocks.libraryChanged).toBe(1);
		await invoke("after-recording-card:action", fromCard, "delete");
		expect(mocks.libraryChanged).toBe(2);
	});

	it("also after a Delete that failed part-way", async () => {
		await touch("recording-1.mic.m4a");
		await finishRecording();
		mocks.libraryChanged = 0;
		// The sidecar goes first; the video then fails to move.
		vi.mocked(shell.trashItem)
			.mockImplementationOnce(async (file: string) => {
				await fs.rm(file);
			})
			.mockRejectedValueOnce(new Error("Trash unavailable"));
		expect(await invoke("after-recording-card:action", fromCard, "delete")).toEqual({
			success: false,
			error: "failed",
		});
		expect(mocks.libraryChanged).toBe(1);
	});

	it("Edit and Close leave the library alone", async () => {
		await finishRecording();
		mocks.libraryChanged = 0;
		await invoke("after-recording-card:action", fromCard, "close");
		await finishRecording("recording-2.mp4");
		mocks.libraryChanged = 0;
		await invoke("after-recording-card:action", fromCard, "edit");
		expect(mocks.libraryChanged).toBe(0);
	});
});

describe("waiting for the recorder's background work", () => {
	beforeEach(() => {
		mocks.settings[AFTER_RECORDING_SETTING] = "showCard";
		mocks.hud = makeHud();
	});

	it("Delete waits for the late webcam and trashes it with the recording", async () => {
		const { videoPath } = await finishRecording("recording-3.mp4");
		let settled = false;
		const deleting = (
			invoke("after-recording-card:action", fromCard, "delete") as Promise<unknown>
		).then((result) => {
			settled = true;
			return result;
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(settled).toBe(false);
		expect(mocks.trashed).toEqual([]);

		// The recorder publishes the webcam it finished in the background, then reports done.
		const webcamPath = await touch("webcam-1700000000900.webm");
		state.setCurrentRecordingSession({ videoPath, webcamPath, timeOffsetMs: 40 });
		await invoke("after-recording-card:recording-ready", {}, "/elsewhere/other.mp4");
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(settled).toBe(false);
		await invoke("after-recording-card:recording-ready", {}, videoPath);

		expect(await deleting).toEqual({ success: true });
		expect([...mocks.trashed].sort()).toEqual([videoPath, webcamPath].sort());
		expect(mocks.hud?.closed).toEqual([]);
	});

	it("updates the card's size once the recorder rewrote the file", async () => {
		const { videoPath } = await finishRecording("recording-4.mp4");
		await fs.writeFile(videoPath, Buffer.alloc(4096));
		mocks.cardContents.send.mockClear();
		await invoke("after-recording-card:recording-ready", {}, videoPath);
		expect(mocks.cardContents.send).toHaveBeenCalledWith(
			"after-recording-card-changed",
			expect.objectContaining({ bytes: 4096 }),
		);
		expect(await invoke("after-recording-card:get")).toMatchObject({ bytes: 4096 });
	});

	it("stops waiting when the recorder bar closes", async () => {
		const { videoPath } = await finishRecording("recording-5.mp4");
		const deleting = invoke("after-recording-card:action", fromCard, "delete");
		for (const listener of mocks.hud?.closed ?? []) listener();
		expect(await deleting).toEqual({ success: true });
		expect(mocks.trashed).toEqual([videoPath]);
	});

	it("Close and Edit never wait", async () => {
		await finishRecording("recording-6.mp4");
		expect(await invoke("after-recording-card:action", fromCard, "edit")).toEqual({
			success: true,
		});
		expect(openEditor).toHaveBeenCalledTimes(1);
	});

	it("a slow Delete never closes the card of a newer recording", async () => {
		const firstHud = mocks.hud;
		const first = await finishRecording("recording-7.mp4");
		const deleting = invoke("after-recording-card:action", fromCard, "delete");
		mocks.hud = makeHud();
		await finishRecording("recording-8.mp4");
		// The first recording's background work ends while the second card is up.
		for (const listener of firstHud?.closed ?? []) listener();
		expect(await deleting).toEqual({ success: true });
		expect(mocks.trashed).toEqual([first.videoPath]);
		expect(mocks.cardOpen).toBe(true);
		expect(await invoke("after-recording-card:get")).toMatchObject({
			fileName: "recording-8.mp4",
		});
	});
});

describe("trashRecordingBundle", () => {
	it("refuses recordings outside the recordings folder", async () => {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-outside-"));
		try {
			const videoPath = path.join(outside, "clip.mp4");
			await fs.writeFile(videoPath, "x");
			const trash = vi.fn(async () => undefined);
			const discard = vi.fn(async () => undefined);
			await expect(trashRecordingBundle({ videoPath }, trash, discard)).rejects.toThrow(
				"recordings folder",
			);
			expect(trash).not.toHaveBeenCalled();
			// A refused delete must not cost the recording its audio mix.
			expect(discard).not.toHaveBeenCalled();
		} finally {
			await fs.rm(outside, { recursive: true, force: true });
		}
	});

	it("never trashes a linked webcam outside the recordings folder", async () => {
		const outside = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-outside-"));
		try {
			const webcamPath = path.join(outside, "cam.webm");
			await fs.writeFile(webcamPath, "x");
			const videoPath = await touch("recording-2.mp4");
			const trash = vi.fn(async () => undefined);
			expect(await trashRecordingBundle({ videoPath, webcamPath }, trash)).toEqual([
				videoPath,
			]);
		} finally {
			await fs.rm(outside, { recursive: true, force: true });
		}
	});
});
