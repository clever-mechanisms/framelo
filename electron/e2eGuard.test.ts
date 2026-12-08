import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => {
	const permissionHandlers: Record<string, unknown> = {};
	return {
		permissionHandlers,
		module: {
			app: {
				getPath: (name: string) =>
					name === "appData" ? "/Users/me/Library" : "/tmp/run/profile",
				getName: () => "Framelo",
				setActivationPolicy: vi.fn(),
				dock: { hide: vi.fn() },
				focus: vi.fn(),
				on: vi.fn(),
			},
			BrowserWindow: class {},
			systemPreferences: {
				askForMediaAccess: vi.fn(async () => true),
				isTrustedAccessibilityClient: vi.fn((_prompt: boolean) => true),
			},
			desktopCapturer: { getSources: vi.fn(async () => [{ id: "screen:1" }]) },
			shell: {
				openExternal: vi.fn(async () => undefined),
				openPath: vi.fn(async () => ""),
				showItemInFolder: vi.fn(),
				trashItem: vi.fn(async () => undefined),
			},
			session: {
				defaultSession: {
					setPermissionCheckHandler: (handler: unknown) => {
						permissionHandlers.check = handler;
					},
					setPermissionRequestHandler: (handler: unknown) => {
						permissionHandlers.request = handler;
					},
					setDevicePermissionHandler: (handler: unknown) => {
						permissionHandlers.device = handler;
					},
					setDisplayMediaRequestHandler: (handler: unknown) => {
						permissionHandlers.display = handler;
					},
				},
			},
		},
	};
});

vi.mock("electron", () => electron.module);

async function loadGuard(e2e: boolean) {
	vi.resetModules();
	if (e2e) vi.stubEnv("FRAMELO_E2E", "1");
	return import("./e2eGuard");
}

const originals = {
	systemPreferences: { ...electron.module.systemPreferences },
	desktopCapturer: { ...electron.module.desktopCapturer },
	shell: { ...electron.module.shell },
};

beforeEach(() => {
	vi.unstubAllEnvs();
	vi.stubEnv("FRAMELO_E2E", "");
	// The guard patches the electron objects in place; each test starts from the real ones.
	Object.assign(electron.module.systemPreferences, originals.systemPreferences);
	Object.assign(electron.module.desktopCapturer, originals.desktopCapturer);
	Object.assign(electron.module.shell, originals.shell);
	vi.clearAllMocks();
	for (const key of Object.keys(electron.permissionHandlers))
		delete electron.permissionHandlers[key];
});

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("e2e guard", () => {
	it("leaves the app alone outside an e2e run", async () => {
		const { askForMediaAccess } = electron.module.systemPreferences;
		const guard = await loadGuard(false);
		expect(guard.IS_E2E_RUN).toBe(false);
		expect(() => guard.assertNativeHelperAllowed("helper")).not.toThrow();
		guard.installE2eSessionGuards();
		expect(electron.permissionHandlers).toEqual({});
		expect(electron.module.systemPreferences.askForMediaAccess).toBe(askForMediaAccess);
	});

	it("refuses capture, prompts and native helpers under FRAMELO_E2E=1", async () => {
		const guard = await loadGuard(true);
		const { systemPreferences, desktopCapturer } = electron.module;
		expect(guard.IS_E2E_RUN).toBe(true);
		expect(() => guard.assertNativeHelperAllowed("native ScreenCaptureKit helper")).toThrow(
			/disabled while FRAMELO_E2E=1/,
		);
		await expect(systemPreferences.askForMediaAccess()).resolves.toBe(false);
		await expect(desktopCapturer.getSources()).resolves.toEqual([]);

		guard.installE2eSessionGuards();
		const handlers = electron.permissionHandlers as {
			check: () => boolean;
			request: (
				contents: unknown,
				permission: string,
				callback: (granted: boolean) => void,
			) => void;
			display: (request: unknown, callback: (streams: object) => void) => void;
		};
		expect(handlers.check()).toBe(false);
		const granted = vi.fn();
		handlers.request(null, "media", granted);
		expect(granted).toHaveBeenCalledWith(false);
		const streams = vi.fn();
		handlers.display({}, streams);
		expect(streams).toHaveBeenCalledWith({});
	});

	it("only ever asks macOS whether Accessibility is trusted, never prompts", async () => {
		const original = electron.module.systemPreferences.isTrustedAccessibilityClient;
		await loadGuard(true);
		electron.module.systemPreferences.isTrustedAccessibilityClient(true);
		expect(original).toHaveBeenLastCalledWith(false);
	});
});
