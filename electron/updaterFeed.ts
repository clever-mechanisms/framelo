import { app } from "electron";
import { autoUpdater } from "electron-updater";
import { readAppSetting, writeAppSetting } from "./appSettingsStore";
import { getUpdateChannelConfiguration } from "./updateChannel";
import { writeUpdaterLog } from "./updaterLog";

// The publish config in electron-builder.json5 targets GitHub Releases on
// clever-mechanisms/framelo (publishing latest-mac.yml / beta-mac.yml).
const FRAMELO_RELEASE_FEED_UNAVAILABLE = false;
const AUTO_UPDATES_DISABLED =
	FRAMELO_RELEASE_FEED_UNAVAILABLE || process.env.FRAMELO_DISABLE_AUTO_UPDATES === "1";
const UPDATE_FEED_URL_OVERRIDE = process.env.FRAMELO_UPDATE_FEED_URL?.trim() ?? "";
const EXPERIMENTAL_UPDATES_SETTING_KEY = "experimentalUpdatesEnabled";

export function configureUpdateFeed() {
	if (!UPDATE_FEED_URL_OVERRIDE) {
		writeUpdaterLog("Using published GitHub update feed (clever-mechanisms/framelo).");
		return;
	}

	autoUpdater.setFeedURL({
		provider: "generic",
		url: UPDATE_FEED_URL_OVERRIDE,
		channel: "latest",
	});
	writeUpdaterLog(`Using overridden update feed: ${UPDATE_FEED_URL_OVERRIDE}`);
}

export function getExperimentalUpdatesEnabled() {
	return readAppSetting(EXPERIMENTAL_UPDATES_SETTING_KEY) === true;
}

export function applyExperimentalUpdatesPreference() {
	const enabled = getExperimentalUpdatesEnabled();
	const { channel, allowPrerelease, allowDowngrade } = getUpdateChannelConfiguration(enabled);
	autoUpdater.channel = channel;
	autoUpdater.allowPrerelease = allowPrerelease;
	// Changing channels enables downgrades inside electron-updater. Framelo never
	// needs that behaviour: opting out waits for the next stable version instead.
	autoUpdater.allowDowngrade = allowDowngrade;
	writeUpdaterLog(
		`Update channel configured: ${enabled ? "experimental" : "stable"} (${channel}).`,
	);
	return enabled;
}

export function setExperimentalUpdatesEnabled(enabled: boolean) {
	writeAppSetting(EXPERIMENTAL_UPDATES_SETTING_KEY, enabled);
	applyExperimentalUpdatesPreference();
	writeUpdaterLog(`Experimental updates ${enabled ? "enabled" : "disabled"} by user.`);
	return enabled;
}

export function canUseAutoUpdates() {
	return !AUTO_UPDATES_DISABLED && app.isPackaged && !process.mas;
}

export function getAutoUpdatesUnavailableDetail(): string {
	if (FRAMELO_RELEASE_FEED_UNAVAILABLE) {
		return "Framelo has no published release feed yet, so automatic updates are turned off in this build.";
	}
	if (AUTO_UPDATES_DISABLED) {
		return "This build disabled auto-updates through FRAMELO_DISABLE_AUTO_UPDATES=1.";
	}
	return "Development builds do not ship the packaged update metadata required by electron-updater.";
}

export function describeAutoUpdatesAvailability() {
	return `packaged=${app.isPackaged} mas=${process.mas ? "yes" : "no"} disabled=${AUTO_UPDATES_DISABLED ? "yes" : "no"}`;
}
