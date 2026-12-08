import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCountdownController } from "./countdownController";

function fixture(loading = false) {
	const contents = Object.assign(new EventEmitter(), {
		isLoadingMainFrame: () => loading,
		isDestroyed: () => false,
		send: vi.fn(),
	});
	const win = Object.assign(new EventEmitter(), {
		webContents: contents,
		isDestroyed: () => false,
		close: vi.fn(),
	});
	const state = vi.fn();
	const controller = createCountdownController(() => win as unknown as BrowserWindow, state);
	return { controller, win, contents, state };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
it("cancels an active countdown immediately and allows another start", async () => {
	const { controller, state } = fixture();
	const pending = controller.start(3);
	controller.cancel();
	await expect(pending).resolves.toEqual({ success: false, cancelled: true });
	expect(state).toHaveBeenLastCalledWith(null);
	expect(vi.getTimerCount()).toBe(0);
	const next = controller.start(1);
	await vi.advanceTimersByTimeAsync(1000);
	await expect(next).resolves.toEqual({ success: true });
});
it("settles cancellation before the countdown renderer finishes loading", async () => {
	const { controller, contents } = fixture(true);
	const pending = controller.start(3);
	controller.cancel();
	await expect(pending).resolves.toEqual({ success: false, cancelled: true });
	contents.emit("did-finish-load");
	expect(contents.send).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});
it.each([
	"closed",
	"render-process-gone",
])("settles when the window exits through %s", async (event) => {
	const { controller, win, contents } = fixture(true);
	const pending = controller.start(3);
	(event === "closed" ? win : contents).emit(event);
	await expect(pending).resolves.toEqual({ success: false, cancelled: true });
});
it("settles loading failures and releases the countdown lock", async () => {
	const { controller, contents } = fixture(true);
	const pending = controller.start(3);
	contents.emit("did-fail-load");
	await expect(pending).resolves.toMatchObject({ success: false, error: expect.any(String) });
	const next = controller.start(1);
	contents.emit("did-finish-load");
	await vi.advanceTimersByTimeAsync(1000);
	await expect(next).resolves.toEqual({ success: true });
});
it("rejects concurrent starts and emits ticks until normal completion", async () => {
	const { controller, contents } = fixture();
	const pending = controller.start(2);
	await expect(controller.start(3)).resolves.toMatchObject({
		success: false,
		error: expect.any(String),
	});
	await vi.advanceTimersByTimeAsync(2000);
	await expect(pending).resolves.toEqual({ success: true });
	expect(contents.send.mock.calls).toEqual([
		["countdown-tick", 2],
		["countdown-tick", 1],
	]);
	expect(vi.getTimerCount()).toBe(0);
});
it("resets state if creating the countdown window fails", async () => {
	const state = vi.fn();
	const controller = createCountdownController(() => {
		throw Error("window unavailable");
	}, state);
	await expect(controller.start(3)).resolves.toMatchObject({
		success: false,
		error: expect.any(String),
	});
	expect(state).toHaveBeenLastCalledWith(null);
});
it("shows a prepared window instead of creating another on start", async () => {
	const contents = Object.assign(new EventEmitter(), {
		isLoadingMainFrame: () => false,
		isDestroyed: () => false,
		send: vi.fn(),
	});
	const win = Object.assign(new EventEmitter(), {
		webContents: contents,
		isDestroyed: () => false,
		close: vi.fn(),
	});
	const createWindow = vi.fn(() => win as unknown as BrowserWindow);
	const present = vi.fn();
	const controller = createCountdownController(createWindow, vi.fn(), present);

	expect(controller.prepare()).toEqual({ success: true });
	expect(createWindow).toHaveBeenCalledWith({ showWhenLoaded: false });
	expect(controller.prepare()).toEqual({ success: true });
	expect(createWindow).toHaveBeenCalledTimes(1);

	const pending = controller.start(1);
	expect(createWindow).toHaveBeenCalledTimes(1);
	expect(present).toHaveBeenCalledWith(win);
	expect(contents.send).toHaveBeenCalledWith("countdown-tick", 1);
	await vi.advanceTimersByTimeAsync(1000);
	await expect(pending).resolves.toEqual({ success: true });
	expect(win.close).toHaveBeenCalled();
});
it("closes a prepared window on cancel or when it goes unused", () => {
	const makeWin = () =>
		Object.assign(new EventEmitter(), {
			webContents: Object.assign(new EventEmitter(), {
				isLoadingMainFrame: () => false,
				isDestroyed: () => false,
				send: vi.fn(),
			}),
			isDestroyed: () => false,
			close: vi.fn(),
		});
	const first = makeWin();
	const second = makeWin();
	const wins = [first, second];
	const controller = createCountdownController(
		() => wins.shift() as unknown as BrowserWindow,
		vi.fn(),
	);

	controller.prepare();
	controller.cancel();
	expect(first.close).toHaveBeenCalled();

	controller.prepare();
	vi.advanceTimersByTime(20_000);
	expect(second.close).toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});
