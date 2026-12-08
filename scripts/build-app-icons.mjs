import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MACOS_TOOLS } from "./tool-paths.mjs";

// Run on macOS: node scripts/build-app-icons.mjs [master.png]
const root = fileURLToPath(new URL("..", import.meta.url));
const master = path.resolve(root, process.argv[2] || "branding/source-assets/framelo-icon.png");
const temporary = mkdtempSync(path.join(tmpdir(), "framelo-icons-"));
const sizes = [16, 32, 64, 128, 256, 512, 1024];

function copy(source, relative) {
	const destination = path.join(root, relative);
	mkdirSync(path.dirname(destination), { recursive: true });
	copyFileSync(source, destination);
}

try {
	for (const size of sizes) {
		const resized = path.join(temporary, `${size}.png`);
		execFileSync(
			MACOS_TOOLS.sips,
			["-z", String(size), String(size), master, "--out", resized],
			{
				stdio: "ignore",
			},
		);
		copy(resized, `public/app-icons/framelo-${size}.png`);
		copy(resized, `public/app-icons/framelomac-${size}.png`);
		copy(resized, `branding/source-assets/${size}-mac.png`);
	}

	const iconset = path.join(temporary, "Framelo.iconset");
	mkdirSync(iconset);
	for (const size of [16, 32, 128, 256, 512]) {
		copyFileSync(
			path.join(temporary, `${size}.png`),
			path.join(iconset, `icon_${size}x${size}.png`),
		);
		copyFileSync(
			path.join(temporary, `${size * 2}.png`),
			path.join(iconset, `icon_${size}x${size}@2x.png`),
		);
	}
	execFileSync(MACOS_TOOLS.iconutil, [
		"-c",
		"icns",
		iconset,
		"-o",
		path.join(root, "icons/icons/mac/icon.icns"),
	]);
	console.log("Updated Framelo PNG and macOS ICNS assets.");
} finally {
	rmSync(temporary, { recursive: true, force: true });
}
