import { EventEmitter } from "node:events";
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
	setImage: vi.fn(),
	menu: vi.fn(),
	destroy: vi.fn(),
	fromBuffer: vi.fn(),
	template: vi.fn(),
	dockShow: vi.fn(async () => {}),
	hide: vi.fn(),
	login: false,
	settings: {} as Record<string, unknown>,
	windows: [] as EventEmitter[],
}));
vi.mock("electron", async () => {
	const { EventEmitter } = await import("node:events");
	return {
		ipcMain: { handle: vi.fn() },
		Tray: class {
			setImage = f.setImage;
			setContextMenu = f.menu;
			destroy = f.destroy;
			setToolTip() {}
		},
		Menu: { buildFromTemplate: (items: unknown) => items },
		nativeImage: {
			createFromBuffer: (b: Buffer, opt: unknown) => {
				f.fromBuffer(b, opt);
				return { setTemplateImage: f.template };
			},
		},
		app: Object.assign(new EventEmitter(), {
			dock: { show: f.dockShow, hide: f.hide },
			getLoginItemSettings: () => ({ openAtLogin: f.login }),
			setLoginItemSettings: ({ openAtLogin }: { openAtLogin: boolean }) => {
				f.login = openAtLogin;
			},
		}),
		BrowserWindow: { getAllWindows: () => f.windows },
	};
});
vi.mock("./appSettingsStore", () => ({
	readAppSettingsStore: () => ({ ...f.settings }),
	writeAppSettingsStore: (s: Record<string, unknown>) => {
		f.settings = s;
	},
}));

import { app } from "electron";
import {
	getAppShellPreferences,
	observeDockVisibility,
	setAppShellPreferences,
	shouldShowDockIcon,
} from "./dockVisibility";
import {
	isSystemStopSharingInterruption,
	reportNativeCaptureInterrupted,
} from "./ipc/recording/nativeCaptureHelper";
import { createTrayController } from "./tray";
import {
	createIdleTrayIcon,
	createRecordingTimerTrayIcon,
	formatTrayTime,
	renderIdleTrayIconPng,
	renderRecordingTimerTrayIconPng,
} from "./trayIcon";

vi.mock("./ipc/recording/events", () => ({ emitRecordingInterrupted: vi.fn() }));

beforeEach(() => {
	vi.clearAllMocks();
	f.login = false;
	f.settings = {};
	f.windows = [];
});
afterEach(() => {
	vi.useRealTimers();
});
function pixels(png: Buffer) {
	const size = png.readUInt32BE(33);
	expect(png.toString("ascii", 37, 41)).toBe("IDAT");
	return inflateSync(png.subarray(41, 41 + size));
}
it("renders transparent monochrome Retina template images", () => {
	const png = renderIdleTrayIconPng();
	expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([36, 36]);
	const bytes = pixels(png);
	expect(bytes.length).toBe((1 + 36 * 4) * 36);
	expect(bytes.includes(255)).toBe(true);
	for (let y = 0; y < 36; y++)
		for (let x = 0; x < 36; x++) expect(bytes.readUIntBE(y * 145 + 1 + x * 4, 3)).toBe(0);
	createIdleTrayIcon();
	createRecordingTimerTrayIcon(12, false);
	expect(f.fromBuffer).toHaveBeenCalledWith(expect.any(Buffer), { scaleFactor: 2 });
	expect(f.template.mock.calls).toEqual([[true], [true]]);
});
it("keeps timer cells and canvas steady across digit, minute and hour changes", () => {
	for (const t of [0, 1, 7, 9, 10, 59, 60, 599, 3599, 3600, 35999, 36000, 360000]) {
		const png = renderRecordingTimerTrayIconPng(t, false);
		expect(png.readUInt32BE(16)).toBe(t < 3600 ? 128 : 156);
		expect(png.readUInt32BE(20)).toBe(36);
	}
	expect(formatTrayTime(3599)).toBe("59:59");
	expect(formatTrayTime(36001)).toBe("10:00:01");
	const running = pixels(renderRecordingTimerTrayIconPng(11, false));
	const paused = pixels(renderRecordingTimerTrayIconPng(11, true));
	expect(running).not.toEqual(paused);
	for (let row = 0; row < 36; row++)
		expect(running.subarray(row * 513 + 97, (row + 1) * 513)).toEqual(
			paused.subarray(row * 513 + 97, (row + 1) * 513),
		);
});

it("changes menus on transitions, keeps an open menu stable on ticks and excludes pauses", async () => {
	vi.useFakeTimers();
	vi.setSystemTime(20_000);
	const deps = {
		command: vi.fn(),
		quit: vi.fn(),
		openRecent: vi.fn(),
		openLibrary: vi.fn(),
		openPreferences: vi.fn(),
		lastArea: () => ({ displayId: 2, x: 0, y: 0, width: 400, height: 250 }),
		listRecent: vi.fn(async () =>
			Array.from({ length: 7 }, (_, i) => "/recordings/" + i + ".mp4"),
		),
	};
	const tray = createTrayController(deps);
	const items = () => f.menu.mock.lastCall![0];
	const find = (label: string) =>
		items().find((item: { label?: string }) => item.label === label);
	tray.setEnabled(true);
	expect(find("Recent Recordings").submenu[0].enabled).toBe(false);
	await Promise.resolve();
	for (const [label, kind] of [
		["Record Display", "record-display"],
		["Record Window", "record-window"],
		["Record Area", "record-area"],
		["Record Last Area (400×250)", "record-last-area"],
	]) {
		find(label).click();
		expect(deps.command).toHaveBeenLastCalledWith(kind);
	}
	expect(find("Recent Recordings").submenu).toHaveLength(5);
	find("Recent Recordings").submenu[1].click();
	expect(deps.openRecent).toHaveBeenCalledWith("/recordings/1.mp4");
	find("Open Library").click();
	find("Preferences…").click();
	find("Quit Framelo").click();
	expect(deps.openLibrary).toHaveBeenCalledOnce();
	expect(deps.openPreferences).toHaveBeenCalledOnce();
	expect(deps.quit).toHaveBeenCalledOnce();
	tray.setRecordingState({ recording: true, paused: false, startedAtMs: 19_000 });
	expect(find("Recording · 00:01").enabled).toBe(false);
	expect(find("Recent Recordings").enabled).toBe(false);
	expect(find("Recent Recordings").submenu[0].enabled).toBe(false);
	expect(find("Open Library").enabled).toBe(false);
	expect(find("Preferences…").enabled).toBe(false);
	const menus = f.menu.mock.calls.length;
	vi.advanceTimersByTime(2000);
	expect(f.menu).toHaveBeenCalledTimes(menus);
	find("Pause Recording").click();
	expect(deps.command).toHaveBeenLastCalledWith("pause");
	tray.setPaused(true);
	expect(find("Paused · 00:03")).toBeTruthy();
	expect(vi.getTimerCount()).toBe(0);
	vi.advanceTimersByTime(5000);
	find("Resume Recording").click();
	tray.setPaused(false);
	expect(find("Recording · 00:03")).toBeTruthy();
	find("Stop Recording").click();
	expect(deps.command).toHaveBeenLastCalledWith("stop");
	tray.setEnabled(false);
	expect(f.destroy).toHaveBeenCalledOnce();
	expect(vi.getTimerCount()).toBe(0);
	tray.setEnabled(true);
	tray.setRecordingState({ recording: false, paused: false });
	await Promise.resolve();
	expect(find("Record Display")).toBeTruthy();
	expect(vi.getTimerCount()).toBe(0);
	tray.dispose();
});

it("applies startup preferences and restores the Dock as a full window opens", async () => {
	const initial = getAppShellPreferences();
	expect(initial).toEqual({
		success: true,
		menuBarIconEnabled: true,
		hideDockWhenIdle: false,
		launchAtLogin: false,
	});
	const prefs = setAppShellPreferences({ hideDockWhenIdle: true, launchAtLogin: true });
	expect(f.login).toBe(true);
	expect(getAppShellPreferences()).toEqual(prefs);
	let shown = false;
	let minimized = false;
	const win = Object.assign(new EventEmitter(), {
		isDestroyed: () => false,
		isVisible: () => shown,
		isMinimized: () => minimized,
	});
	const dock = observeDockVisibility(() => true, prefs);
	expect(f.hide).toHaveBeenCalledOnce();
	f.windows.push(win);
	(app as unknown as EventEmitter).emit("browser-window-created", {}, win);
	shown = true;
	win.emit("show");
	expect(f.dockShow).toHaveBeenCalledOnce();
	shown = false;
	minimized = true;
	win.emit("minimize");
	expect(f.hide).toHaveBeenCalledOnce();
	minimized = false;
	win.emit("hide");
	expect(f.hide).toHaveBeenCalledTimes(2);
	f.dockShow.mockRejectedValueOnce(new Error("dock unavailable"));
	shown = true;
	win.emit("show");
	await Promise.resolve();
	await Promise.resolve();
	win.emit("show");
	expect(f.dockShow).toHaveBeenCalledTimes(3);
	dock.update(setAppShellPreferences({ menuBarIconEnabled: false, launchAtLogin: false }));
	expect(f.dockShow).toHaveBeenCalledTimes(3);
	expect(f.login).toBe(false);
	dock.dispose();
	for (const menuBarIconEnabled of [false, true])
		for (const hideDockWhenIdle of [false, true])
			for (const hasVisibleAppWindow of [false, true])
				expect(
					shouldShowDockIcon({
						menuBarIconEnabled,
						hideDockWhenIdle,
						hasVisibleAppWindow,
					}),
				).toBe(!menuBarIconEnabled || !hideDockWhenIdle || hasVisibleAppWindow);
});

it("recognizes only system Stop Sharing markers and prioritizes a closed window", () => {
	for (const detail of [
		"stopped by the user",
		"user stopped",
		"stopped by the system",
		"Stop Sharing",
		"userStopped",
		"-3808",
	]) {
		expect(isSystemStopSharingInterruption("STREAM_STOPPED: " + detail)).toBe(true);
	}
	expect(isSystemStopSharingInterruption("STREAM_STOPPED: network\nuser stopped")).toBe(false);
	const notify = vi.fn();
	reportNativeCaptureInterrupted("STREAM_STOPPED: userStopped", notify);
	expect(notify).toHaveBeenCalledWith({
		reason: "system-stop-sharing",
		message: "Recording stopped from macOS screen sharing controls. Saving your recording…",
	});
	reportNativeCaptureInterrupted("WINDOW_UNAVAILABLE\nSTREAM_STOPPED: userStopped", notify);
	expect(notify).toHaveBeenLastCalledWith(
		expect.objectContaining({ reason: "window-unavailable" }),
	);
});

vi.mock("./appPaths", () => ({ USER_DATA_PATH: "/unused", RECORDINGS_DIR: "/clips" }));
vi.mock("./ipc/register/sources", () => ({}));
vi.mock("./ipc/project/manager", () => ({ rememberApprovedLocalReadPath: vi.fn() }));
vi.mock("./ipc/recording/backgroundAudioMix", () => ({}));
vi.mock("./hudOverlayCaptureProtection", () => ({}));
vi.mock("./ipc/countdown", () => ({}));
vi.mock("./ipc/recording/nativeCaptureStop", () => ({}));
vi.mock("./ipc/recording/nativeCaptureStart", () => ({
	prepareNativeScreenCapture: async () => ({
		config: {},
		helperPath: "mock",
		recordingsDir: "/clips",
		outputs: {
			outputPath: "/clips/video.mp4",
			systemAudioOutputPath: "/clips/system.m4a",
			microphoneOutputPath: "/clips/mic.m4a",
		},
	}),
	finishNativeCaptureStart: () => ({ success: true }),
}));
const capture = vi.hoisted(() => ({ spawn: vi.fn(), recover: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
	...(await original<typeof import("node:child_process")>()),
	spawn: capture.spawn,
}));
vi.mock("./ipc/recording/mac", () => ({ recoverNativeMacCaptureOutput: capture.recover }));

it("delivers an unexpected helper exit immediately and recovers its own audio and video paths", async () => {
	const { nativeCaptureSession: session } = await import("./ipc/recording/nativeCaptureSession");
	const { registerNativeCaptureHandlers } = await import("./ipc/register/recordingNative");
	const { ipcState } = await import("./ipcCore/state");
	const state = { setRecordingState: vi.fn(), isUserRecording: () => true };
	const present = vi.fn();
	registerNativeCaptureHandlers(state, undefined, present);
	const helper = Object.assign(new EventEmitter(), {
		stdout: new EventEmitter(),
		stderr: new EventEmitter(),
	});
	capture.spawn.mockReturnValue(helper);
	const interrupted = vi.fn();
	const unsubscribe = session.onInterrupted(interrupted);
	const start = session.start(
		{ id: "screen:1", name: "Screen", display_id: "1" },
		undefined,
		null,
	);
	await vi.waitFor(() => expect(helper.stdout.listenerCount("data")).toBe(2));
	helper.stdout.emit("data", Buffer.from("Recording started 1234\n"));
	await start;
	helper.stderr.emit("data", Buffer.from("STREAM_STOPPED: stopped by the user\n"));
	capture.recover.mockResolvedValue({
		success: true,
		path: "/clips/video.mp4",
		webcamPath: "/clips/cam.mp4",
		webcamTimeOffsetMs: 24,
	});
	helper.emit("close", 1);
	expect(interrupted).toHaveBeenCalledWith(
		expect.objectContaining({ reason: "system-stop-sharing" }),
	);
	expect(session.active).toBe(false);
	await Promise.all([session.recover(), session.recover()]);
	expect(capture.recover).toHaveBeenCalledOnce();
	expect(capture.recover).toHaveBeenCalledWith(
		expect.objectContaining({
			process: null,
			targetPath: "/clips/video.mp4",
			systemAudioPath: "/clips/system.m4a",
			microphonePath: "/clips/mic.m4a",
		}),
	);
	expect(state.setRecordingState).toHaveBeenCalledWith(false);
	await vi.waitFor(() => expect(present).toHaveBeenCalledOnce());
	expect(ipcState.currentRecordingSession).toMatchObject({
		videoPath: "/clips/video.mp4",
		webcamPath: "/clips/cam.mp4",
		timeOffsetMs: 24,
	});
	unsubscribe();
});
