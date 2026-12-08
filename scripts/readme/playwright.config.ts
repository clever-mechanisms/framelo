import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// Drives the renderer (no Electron) to film the README animations; see scripts/make-readme-animations.sh.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export default defineConfig({
	testDir: path.join(root, "scripts/readme"),
	testMatch: "*.capture.ts",
	timeout: 180000,
	workers: 1,
	outputDir: path.join(root, "scripts/readme/.out/results"),
	use: {
		baseURL: "http://127.0.0.1:5197",
		viewport: { width: 1440, height: 900 },
	},
	webServer: {
		env: { FRAMELO_RENDERER_ONLY: "1" },
		command: "npx vite --host 127.0.0.1 --port 5197 --strictPort",
		url: "http://127.0.0.1:5197",
		cwd: root,
		reuseExistingServer: false,
		timeout: 180000,
	},
});
