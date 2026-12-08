import { afterEach, describe, expect, it, vi } from "vitest";

const originalDisableEnv = process.env.FRAMELO_DISABLE_AUTO_UPDATES;
const originalFeedOverrideEnv = process.env.FRAMELO_UPDATE_FEED_URL;

async function loadUpdaterFeed({
	isPackaged = true,
	disableEnv,
	feedOverrideEnv,
}: {
	isPackaged?: boolean;
	disableEnv?: string;
	feedOverrideEnv?: string;
} = {}) {
	vi.resetModules();

	if (disableEnv === undefined) {
		delete process.env.FRAMELO_DISABLE_AUTO_UPDATES;
	} else {
		process.env.FRAMELO_DISABLE_AUTO_UPDATES = disableEnv;
	}

	if (feedOverrideEnv === undefined) {
		delete process.env.FRAMELO_UPDATE_FEED_URL;
	} else {
		process.env.FRAMELO_UPDATE_FEED_URL = feedOverrideEnv;
	}

	const setFeedURL = vi.fn();
	const writeUpdaterLog = vi.fn();

	vi.doMock("electron", () => ({
		app: { isPackaged },
	}));
	vi.doMock("electron-updater", () => ({
		autoUpdater: {
			channel: "latest",
			allowPrerelease: false,
			allowDowngrade: false,
			setFeedURL,
		},
	}));
	vi.doMock("./appSettingsStore", () => ({
		readAppSetting: vi.fn(() => false),
		writeAppSetting: vi.fn(),
	}));
	vi.doMock("./updaterLog", () => ({
		writeUpdaterLog,
	}));

	const mod = await import("./updaterFeed");
	return { mod, setFeedURL, writeUpdaterLog };
}

afterEach(() => {
	if (originalDisableEnv === undefined) {
		delete process.env.FRAMELO_DISABLE_AUTO_UPDATES;
	} else {
		process.env.FRAMELO_DISABLE_AUTO_UPDATES = originalDisableEnv;
	}

	if (originalFeedOverrideEnv === undefined) {
		delete process.env.FRAMELO_UPDATE_FEED_URL;
	} else {
		process.env.FRAMELO_UPDATE_FEED_URL = originalFeedOverrideEnv;
	}
});

describe("updaterFeed", () => {
	it("enables auto-updates for packaged builds targeting the GitHub release feed", async () => {
		const { mod, setFeedURL, writeUpdaterLog } = await loadUpdaterFeed({ isPackaged: true });

		expect(mod.canUseAutoUpdates()).toBe(true);
		expect(mod.describeAutoUpdatesAvailability()).toContain("disabled=no");

		mod.configureUpdateFeed();
		expect(setFeedURL).not.toHaveBeenCalled();
		expect(writeUpdaterLog).toHaveBeenCalledWith(
			"Using published GitHub update feed (clever-mechanisms/framelo).",
		);
	});

	it("disables auto-updates in development builds", async () => {
		const { mod } = await loadUpdaterFeed({ isPackaged: false });

		expect(mod.canUseAutoUpdates()).toBe(false);
		expect(mod.getAutoUpdatesUnavailableDetail()).toContain("Development builds");
	});

	it("honors FRAMELO_DISABLE_AUTO_UPDATES=1", async () => {
		const { mod } = await loadUpdaterFeed({ isPackaged: true, disableEnv: "1" });

		expect(mod.canUseAutoUpdates()).toBe(false);
		expect(mod.describeAutoUpdatesAvailability()).toContain("disabled=yes");
		expect(mod.getAutoUpdatesUnavailableDetail()).toContain("FRAMELO_DISABLE_AUTO_UPDATES=1");
	});

	it("applies a custom generic feed URL when FRAMELO_UPDATE_FEED_URL is set", async () => {
		const { mod, setFeedURL } = await loadUpdaterFeed({
			isPackaged: true,
			feedOverrideEnv: "https://updates.example.com/mac",
		});

		mod.configureUpdateFeed();
		expect(setFeedURL).toHaveBeenCalledWith({
			provider: "generic",
			url: "https://updates.example.com/mac",
			channel: "latest",
		});
	});
});
