import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { beforeEach, expect, it, vi } from "vitest";
import type { SelectedSource } from "../../ipcCore/types";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	sources: vi.fn(),
	recording: false,
	selected: null as SelectedSource | null,
	exec: vi.fn(),
	windows: vi.fn(),
	writeAppSetting: vi.fn(),
	setHudRecordingPreparationActive: vi.fn(),
}));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (name: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(name, handler),
	},
	app: { getName: () => "Framelo", focus: vi.fn() },
	BrowserWindow: { getAllWindows: mocks.windows },
	desktopCapturer: { getSources: mocks.sources },
}));
vi.mock("node:child_process", () => ({ execFile: mocks.exec }));
vi.mock("node:util", () => ({ promisify: () => mocks.exec }));
vi.mock("../../appSettingsStore", () => ({ writeAppSetting: mocks.writeAppSetting }));
vi.mock("../../hudEditorModeState", () => ({
	setHudRecordingPreparationActive: mocks.setHudRecordingPreparationActive,
}));
vi.mock("../../hudOverlayState", () => ({}));
vi.mock("../../hudOverlayWindow", () => ({}));
vi.mock("../../ipcCore/constants", () => ({ ALLOW_FRAMELO_WINDOW_CAPTURE: false }));
vi.mock("../cursor/bounds", () => ({ stopWindowBoundsCapture: vi.fn() }));
vi.mock("../cursor/captureSession", () => ({
	cursorCaptureSession: {
		get active() {
			return mocks.recording;
		},
	},
}));
vi.mock("../captureSelection", () => ({
	getSessionCaptureSource: () => mocks.selected,
}));
vi.mock("../../ipcCore/state", () => ({
	ipcState: {
		get selectedSource() {
			return mocks.selected;
		},
	},
	setSelectedSource: (source: SelectedSource) => {
		mocks.selected = source;
	},
}));
vi.mock("../../ipcCore/utils", () => ({
	parseWindowId: (id: string) => Number(id.split(":")[1]) || null,
	getScreen: () => ({
		getAllDisplays: () => [{ id: 1, bounds: { x: 0, y: 0 } }],
		getPrimaryDisplay: () => ({ id: 1 }),
	}),
}));

import { registerSourceHandlers } from "./sources";

beforeEach(() => {
	vi.clearAllMocks();
	mocks.handlers.clear();
	mocks.recording = false;
	mocks.selected = null;
	mocks.windows.mockReturnValue([]);
	mocks.exec.mockResolvedValue({ stdout: "" });
});
function pickerFixture() {
	let current: BrowserWindow | null = null;
	const win = Object.assign(new EventEmitter(), {
		webContents: {},
		close: () => {
			current = null;
			win.emit("closed");
		},
	});
	const create = vi.fn(() => {
		current = win as unknown as BrowserWindow;
		return current;
	});
	const createEditor = vi.fn();
	registerSourceHandlers({
		createEditorWindow: createEditor,
		createSourceSelectorWindow: create,
		getSourceSelectorWindow: () => current,
	});
	return {
		win,
		create,
		createEditor,
		select: (source: SelectedSource) =>
			mocks.handlers.get("select-source")!({ sender: win.webContents }, source),
	};
}
it("opens recording onboarding from the HUD", () => {
	const picker = pickerFixture();
	const send = vi.fn();
	const destroyedSend = vi.fn();
	mocks.windows.mockReturnValue([
		{ isDestroyed: () => false, webContents: { send } },
		{ isDestroyed: () => true, webContents: { send: destroyedSend } },
	]);
	mocks.handlers.get("show-recording-permissions")!();
	expect(picker.createEditor).toHaveBeenCalledOnce();
	expect(mocks.writeAppSetting).toHaveBeenCalledWith(
		"framelo.onboarding.permissionsRequested",
		true,
	);
	expect(mocks.setHudRecordingPreparationActive).toHaveBeenCalledWith(false);
	expect(send).toHaveBeenCalledWith("recording-permissions-requested");
	expect(destroyedSend).not.toHaveBeenCalled();
});
it("keeps recording onboarding closed during active capture", () => {
	const picker = pickerFixture();
	mocks.recording = true;
	mocks.handlers.get("show-recording-permissions")!();
	expect(picker.createEditor).not.toHaveBeenCalled();
	expect(mocks.writeAppSetting).not.toHaveBeenCalled();
	expect(mocks.setHudRecordingPreparationActive).not.toHaveBeenCalled();
	expect(mocks.windows).not.toHaveBeenCalled();
});
it("applies a selection from the source selector and closes it", async () => {
	const picker = pickerFixture();
	picker.create();
	const close = vi.spyOn(picker.win, "close");
	const source = { id: "screen:1:0", name: "Screen" };
	expect(await picker.select(source)).toEqual(source);
	expect(mocks.selected).toEqual(source);
	expect(close).toHaveBeenCalledOnce();
});
it("does not change sources if recording starts while the window is raised", async () => {
	const picker = pickerFixture();
	mocks.exec.mockImplementation(async () => {
		mocks.recording = true;
		return { stdout: "" };
	});
	await picker.select({ id: "window:101:0", name: "Document", appName: "Notes" });
	expect(mocks.exec).toHaveBeenCalledWith("/usr/bin/open", ["-a", "Notes"], { timeout: 2000 });
	expect(mocks.selected).toBeNull();
});
it("starts with no source and keeps explicit selection within the session", async () => {
	pickerFixture();
	const read = mocks.handlers.get("get-selected-source")!;
	expect(read()).toBeNull();
	const source = { id: "screen:1:0", name: "Screen 1", display_id: "1" };
	mocks.selected = source;
	expect(read()).toEqual(source);
});
