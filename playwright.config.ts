import { defineConfig } from "@playwright/test";

// The renderer alone in Chromium against the Vite dev server, with a mocked desktop bridge
// (tests/ui/bridge.ts). PW_UI_PORT lets parallel checkouts run it side by side.
const port = Number(process.env.PW_UI_PORT ?? 5178);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
	testDir: "./tests/ui",
	// PW_WORKERS caps the workers when other suites share the machine (npm run coverage:all).
	workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : undefined,
	timeout: 30000,
	// The default 5 s lets a busy machine (parallel workers next to other builds) fail
	// assertions the app passes moments later.
	expect: { timeout: 10000 },
	// E2E_COVERAGE=1 collects renderer coverage (tests/support/coverage.ts).
	globalSetup: process.env.E2E_COVERAGE === "1" ? "./tests/ui/coverage.setup.ts" : undefined,
	use: {
		baseURL,
		viewport: { width: 1440, height: 1000 },
		trace: "retain-on-failure",
	},
	webServer: {
		env: {
			FRAMELO_RENDERER_ONLY: "1",
		},
		command: `npx vite --host 127.0.0.1 --port ${port} --strictPort`,
		url: baseURL,
		reuseExistingServer: false,
	},
});
