import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MACOS_TOOLS } from "./tool-paths.mjs";

// `npm run dev` launches the stock Electron.app, so macOS shows "Electron" and its icon in the
// Dock (and briefly again while quitting). This keeps a Framelo-branded copy next to it instead.
const root = fileURLToPath(new URL("..", import.meta.url));
const BUNDLE_REVISION = 2;

function readText(file) {
	try {
		return readFileSync(file, "utf8");
	} catch {
		return null;
	}
}

/** Returns a directory to use as ELECTRON_OVERRIDE_DIST_PATH, or null to keep the stock bundle. */
export function prepareDevElectronBundle() {
	const electronDir = path.dirname(
		createRequire(import.meta.url).resolve("electron/package.json"),
	);
	const sourceApp = path.join(electronDir, "dist", "Electron.app");
	const icon = path.join(root, "icons/icons/mac/icon.icns");
	if (!existsSync(sourceApp) || !existsSync(icon)) return null;

	const { version } = JSON.parse(readFileSync(path.join(electronDir, "package.json"), "utf8"));
	const iconStat = statSync(icon);
	const stamp = JSON.stringify({
		revision: BUNDLE_REVISION,
		version,
		icon: [iconStat.size, iconStat.mtimeMs],
	});
	const distDir = path.join(electronDir, "..", ".cache", "framelo-dev-electron");
	const app = path.join(distDir, "Electron.app");
	const stampFile = path.join(distDir, "stamp.json");
	if (existsSync(app) && readText(stampFile) === stamp) return distDir;

	try {
		rmSync(distDir, { recursive: true, force: true });
		mkdirSync(distDir, { recursive: true });
		execFileSync(MACOS_TOOLS.ditto, [sourceApp, app]);
		const plist = path.join(app, "Contents/Info.plist");
		for (const [key, value] of [
			["CFBundleName", "Framelo"],
			["CFBundleDisplayName", "Framelo"],
			["CFBundleIdentifier", "dev.clevermechanisms.Framelo.dev"],
		]) {
			execFileSync(MACOS_TOOLS.plutil, ["-replace", key, "-string", value, plist]);
		}
		copyFileSync(icon, path.join(app, "Contents/Resources/electron.icns"));
		// Editing Info.plist invalidates the ad-hoc signature macOS requires to launch the app.
		execFileSync(MACOS_TOOLS.codesign, ["--force", "--deep", "--sign", "-", app], {
			stdio: "ignore",
		});
		writeFileSync(stampFile, stamp);
		return distDir;
	} catch (error) {
		console.warn(
			`[dev] Using the stock Electron bundle: ${error instanceof Error ? error.message : error}`,
		);
		rmSync(distDir, { recursive: true, force: true });
		return null;
	}
}
