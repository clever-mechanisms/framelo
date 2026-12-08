import { describe, expect, it, vi } from "vitest";
import type { GlobalHotkeyAction } from "../src/lib/globalHotkeys";
import { createGlobalHotkeyRegistry, type GlobalShortcutApi } from "./globalHotkeys";

function fakeShortcuts(takenByOtherApps: string[] = []) {
	const callbacks = new Map<string, () => void>();
	const api: GlobalShortcutApi & { callbacks: Map<string, () => void> } = {
		callbacks,
		register: vi.fn((accelerator: string, callback: () => void) => {
			if (takenByOtherApps.includes(accelerator) || callbacks.has(accelerator)) return false;
			callbacks.set(accelerator, callback);
			return true;
		}),
		unregister: vi.fn((accelerator: string) => {
			callbacks.delete(accelerator);
		}),
	};
	return api;
}

const start = { code: "KeyR", meta: true, shift: true };
const pause = { code: "KeyP", meta: true, shift: true };

describe("createGlobalHotkeyRegistry", () => {
	it("registers each set shortcut and runs its action on press", () => {
		const shortcuts = fakeShortcuts();
		const actions: GlobalHotkeyAction[] = [];
		const registry = createGlobalHotkeyRegistry({
			shortcuts,
			onAction: (action) => actions.push(action),
		});

		const state = registry.apply({ toggleRecording: start, togglePause: pause });

		expect(state.unavailable).toEqual([]);
		expect([...shortcuts.callbacks.keys()]).toEqual(["Command+Shift+R", "Command+Shift+P"]);
		shortcuts.callbacks.get("Command+Shift+P")?.();
		shortcuts.callbacks.get("Command+Shift+R")?.();
		expect(actions).toEqual(["togglePause", "toggleRecording"]);
	});

	it("reports shortcuts another app owns", () => {
		const shortcuts = fakeShortcuts(["Command+Shift+R"]);
		const registry = createGlobalHotkeyRegistry({
			shortcuts,
			onAction: () => {},
		});

		const state = registry.apply({ toggleRecording: start, togglePause: pause });

		expect(state.unavailable).toEqual(["toggleRecording"]);
		expect([...shortcuts.callbacks.keys()]).toEqual(["Command+Shift+P"]);
	});

	it("treats a registration error as unavailable", () => {
		const shortcuts = fakeShortcuts();
		shortcuts.register = vi.fn(() => {
			throw new Error("bad accelerator");
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const registry = createGlobalHotkeyRegistry({
			shortcuts,
			onAction: () => {},
		});

		expect(registry.apply({ toggleRecording: start }).unavailable).toEqual(["toggleRecording"]);
		warn.mockRestore();
	});

	it("unregisters a cleared shortcut, and everything on dispose", () => {
		const shortcuts = fakeShortcuts();
		const registry = createGlobalHotkeyRegistry({
			shortcuts,
			onAction: () => {},
		});
		registry.apply({ toggleRecording: start, togglePause: pause });

		registry.apply({ toggleRecording: start });

		expect([...shortcuts.callbacks.keys()]).toEqual(["Command+Shift+R"]);
		expect(registry.getState().hotkeys).toEqual({ toggleRecording: start });

		registry.dispose();
		expect(shortcuts.callbacks.size).toBe(0);
	});

	it("never unregisters a shortcut another app owns", () => {
		const shortcuts = fakeShortcuts(["Command+Shift+R"]);
		const registry = createGlobalHotkeyRegistry({
			shortcuts,
			onAction: () => {},
		});
		registry.apply({ toggleRecording: start });
		registry.apply({});
		registry.dispose();
		expect(shortcuts.unregister).not.toHaveBeenCalledWith("Command+Shift+R");
	});

	it("releases every shortcut while suspended and restores them after", () => {
		const shortcuts = fakeShortcuts();
		const onAction = vi.fn();
		const registry = createGlobalHotkeyRegistry({ shortcuts, onAction });
		registry.apply({ toggleRecording: start });

		registry.setSuspended(true);
		expect(shortcuts.callbacks.size).toBe(0);
		// Changes while suspended wait until the shortcuts come back.
		registry.apply({ toggleRecording: start, togglePause: pause });
		expect(shortcuts.callbacks.size).toBe(0);

		registry.setSuspended(false);
		expect([...shortcuts.callbacks.keys()]).toEqual(["Command+Shift+R", "Command+Shift+P"]);
		registry.setSuspended(false);
		expect(shortcuts.register).toHaveBeenCalledTimes(3);
	});
});
