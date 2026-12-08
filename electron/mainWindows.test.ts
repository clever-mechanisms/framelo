import { beforeEach, describe, expect, it, vi } from "vitest";

type FakeWindow = ReturnType<typeof fakeWindow>;

const mocks = vi.hoisted(() => ({
	ready: true,
	whenReady: null as null | (() => void),
	focused: null as unknown,
	hud: null as unknown,
	toast: null as unknown,
	createdHud: null as unknown,
}));
// Window doubles only: no real window is created or shown.
vi.mock("electron", () => ({
	app: {
		isReady: () => mocks.ready,
		whenReady: () =>
			new Promise<void>((resolve) => {
				mocks.whenReady = resolve;
			}),
	},
	BrowserWindow: { getFocusedWindow: () => mocks.focused, getAllWindows: () => [] },
	dialog: {},
}));
vi.mock("./editorWindow", () => ({}));
vi.mock("./hudOverlayState", () => ({ getHudOverlayWindow: () => mocks.hud }));
vi.mock("./hudOverlayWindow", () => ({ createHudOverlayWindow: () => mocks.createdHud }));
vi.mock("./saveBeforeClose", () => ({ createSaveBeforeCloseController: () => ({}) }));
vi.mock("./updateToastWindow", () => ({ getUpdateToastWindow: () => mocks.toast }));
vi.mock("./windows", () => ({}));

function fakeWindow({ destroyed = false, minimized = false, visible = true } = {}) {
	return {
		isDestroyed: vi.fn(() => destroyed),
		isMinimized: vi.fn(() => minimized),
		isVisible: vi.fn(() => visible),
		show: vi.fn(),
		restore: vi.fn(),
		moveTop: vi.fn(),
		focus: vi.fn(),
		once: vi.fn(),
	};
}

async function loadMainWindows() {
	vi.resetModules();
	return import("./mainWindows");
}

function expectBroughtToFront(window: FakeWindow) {
	expect(window.show).toHaveBeenCalled();
	expect(window.moveTop).toHaveBeenCalled();
	expect(window.focus).toHaveBeenCalled();
}

beforeEach(() => {
	mocks.ready = true;
	mocks.whenReady = null;
	mocks.focused = null;
	mocks.hud = null;
	mocks.toast = null;
	mocks.createdHud = fakeWindow();
});

describe("focusOrCreateMainWindow", () => {
	it("brings a visible update toast forward instead of the main window", async () => {
		const { focusOrCreateMainWindow, getMainWindow } = await loadMainWindows();
		const toast = fakeWindow();
		mocks.toast = toast;
		mocks.hud = fakeWindow();

		focusOrCreateMainWindow();

		expectBroughtToFront(toast);
		expect(getMainWindow()).toBeNull();
	});

	it("adopts the open HUD as the main window and restores it when minimized", async () => {
		const { focusOrCreateMainWindow, getMainWindow } = await loadMainWindows();
		const hud = fakeWindow({ minimized: true });
		mocks.hud = hud;
		mocks.toast = fakeWindow({ visible: false });

		focusOrCreateMainWindow();

		expect(getMainWindow()).toBe(hud);
		expectBroughtToFront(hud);
		expect(hud.restore).toHaveBeenCalled();
	});

	it("creates the HUD when no window exists", async () => {
		const { focusOrCreateMainWindow, getMainWindow } = await loadMainWindows();

		focusOrCreateMainWindow();

		expect(getMainWindow()).toBe(mocks.createdHud);
		expect((mocks.createdHud as FakeWindow).show).not.toHaveBeenCalled();
	});

	it("waits for the app to be ready before touching windows", async () => {
		const { focusOrCreateMainWindow, getMainWindow } = await loadMainWindows();
		const hud = fakeWindow();
		mocks.hud = hud;
		mocks.ready = false;

		focusOrCreateMainWindow();
		expect(hud.focus).not.toHaveBeenCalled();

		mocks.ready = true;
		mocks.whenReady?.();
		await vi.waitFor(() => expect(getMainWindow()).toBe(hud));
		expectBroughtToFront(hud);
	});
});

describe("getUpdateDialogWindow", () => {
	it("prefers the focused window, then the main window, then the HUD", async () => {
		const { focusOrCreateMainWindow, getUpdateDialogWindow } = await loadMainWindows();
		const hud = fakeWindow();
		mocks.hud = hud;
		expect(getUpdateDialogWindow()).toBe(hud);

		const main = fakeWindow();
		mocks.hud = main;
		focusOrCreateMainWindow();
		mocks.hud = hud;
		expect(getUpdateDialogWindow()).toBe(main);

		const focused = fakeWindow();
		mocks.focused = focused;
		expect(getUpdateDialogWindow()).toBe(focused);

		mocks.focused = fakeWindow({ destroyed: true });
		expect(getUpdateDialogWindow()).toBe(main);
	});
});
