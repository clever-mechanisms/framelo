import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	takenByOtherApps: new Set<string>(),
	registered: new Set<string>(),
	saved: undefined as unknown,
	writeAppSetting: vi.fn(),
}));
// A fake globalShortcut: no shortcut is registered with the system.
vi.mock("electron", () => ({
	globalShortcut: {
		register: (accelerator: string) => {
			if (mocks.takenByOtherApps.has(accelerator)) return false;
			mocks.registered.add(accelerator);
			return true;
		},
		unregister: (accelerator: string) => mocks.registered.delete(accelerator),
	},
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(channel, handler),
	},
}));
vi.mock("../../appSettingsStore", () => ({
	readAppSetting: () => mocks.saved,
	writeAppSetting: mocks.writeAppSetting,
}));

import { registerGlobalHotkeyHandlers } from "./globalHotkeys";

const CMD_SHIFT_R = { code: "KeyR", meta: true, shift: true };
const CMD_SHIFT_P = { code: "KeyP", meta: true, shift: true };

function setHotkey(action: unknown, hotkey: unknown) {
	return mocks.handlers.get("set-global-hotkey")?.({}, action, hotkey) as {
		success: boolean;
		problem?: string;
		conflictWith?: string;
		state: { hotkeys: Record<string, unknown> };
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.handlers.clear();
	mocks.registered.clear();
	mocks.takenByOtherApps.clear();
	mocks.saved = { toggleRecording: CMD_SHIFT_R };
	registerGlobalHotkeyHandlers(vi.fn());
});

describe("set-global-hotkey", () => {
	it("binds and saves a valid shortcut", () => {
		const result = setHotkey("togglePause", CMD_SHIFT_P);

		expect(result).toMatchObject({ success: true });
		expect(result.state.hotkeys).toEqual({
			toggleRecording: CMD_SHIFT_R,
			togglePause: CMD_SHIFT_P,
		});
		expect(mocks.writeAppSetting).toHaveBeenCalledWith(
			expect.any(String),
			result.state.hotkeys,
		);
	});

	it("clears a shortcut when given null", () => {
		const result = setHotkey("toggleRecording", null);

		expect(result).toMatchObject({ success: true, state: { hotkeys: {} } });
	});

	it.each([
		["an unknown action", "deleteEverything", CMD_SHIFT_P, "unsupportedKey"],
		["a malformed hotkey", "togglePause", { code: 5 }, "unsupportedKey"],
		["a hotkey without modifiers", "togglePause", { code: "KeyP" }, "needsModifier"],
	])("refuses %s and keeps the current shortcuts", (_label, action, hotkey, problem) => {
		const result = setHotkey(action, hotkey);

		expect(result).toMatchObject({ success: false, problem });
		expect(result.state.hotkeys).toEqual({ toggleRecording: CMD_SHIFT_R });
		expect(mocks.writeAppSetting).not.toHaveBeenCalled();
	});

	it("names the action that already uses the shortcut", () => {
		expect(setHotkey("togglePause", CMD_SHIFT_R)).toMatchObject({
			success: false,
			problem: "duplicate",
			conflictWith: "toggleRecording",
		});
	});

	it("keeps the previous shortcut when another app owns the new one", () => {
		mocks.takenByOtherApps.add("Command+Shift+P");

		const result = setHotkey("toggleRecording", CMD_SHIFT_P);

		expect(result).toMatchObject({ success: false, problem: "unavailable" });
		expect(result.state.hotkeys).toEqual({ toggleRecording: CMD_SHIFT_R });
		expect(mocks.writeAppSetting).not.toHaveBeenCalled();
	});
});

describe("set-global-hotkeys-suspended", () => {
	function windowContents() {
		const contents = new EventEmitter();
		return { sender: contents, destroy: () => contents.emit("destroyed") };
	}

	function suspend(window: ReturnType<typeof windowContents>, suspended: unknown) {
		mocks.handlers.get("set-global-hotkeys-suspended")?.({ sender: window.sender }, suspended);
	}

	it("releases the shortcuts while a window records one, until that window resumes", () => {
		const preferences = windowContents();
		const other = windowContents();

		suspend(preferences, true);
		expect(mocks.registered.size).toBe(0);

		suspend(other, false);
		expect(mocks.registered.size).toBe(0);

		suspend(preferences, false);
		expect([...mocks.registered]).toEqual(["Command+Shift+R"]);
	});

	it("restores the shortcuts when the suspending window closes", () => {
		const preferences = windowContents();
		const editor = windowContents();

		suspend(preferences, true);
		suspend(editor, true);
		preferences.destroy();
		expect(mocks.registered.size).toBe(0);

		editor.destroy();
		expect([...mocks.registered]).toEqual(["Command+Shift+R"]);
	});
});
