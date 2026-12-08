import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import electron from "vite-plugin-electron/simple";
import { prepareDevElectronBundle } from "./scripts/dev-electron-bundle.mjs";

/**
 * package.json has `"type": "module"`, so vite-plugin-electron defaults the main build to
 * `lib.formats: ["es"]`, and Vite's mergeConfig concatenates arrays: formats we pass are added to
 * that ESM default instead of replacing it. Vite then makes one Rollup output per format (each
 * overriding `output.format`), all named `[name].cjs`, so an ESM and a CommonJS bundle are both
 * written to main.cjs and whichever lands last wins (in watch mode Rollup writes them
 * concurrently). After the merge, CommonJS is the only format.
 */
function electronMainCjsOnlyPlugin(): Plugin {
	return {
		name: "framelo-electron-main-cjs-only",
		config(config) {
			if (config.build?.lib) config.build.lib.formats = ["cjs"];
		},
	};
}

/** Fails the build when the main bundle isn't plain CommonJS (scripts/smoke-electron-main-cjs.mjs). */
function electronMainCjsGuardPlugin(): Plugin {
	let mainBundlePath = "";
	return {
		name: "framelo-electron-main-cjs-guard",
		configResolved(config) {
			mainBundlePath = path.resolve(config.root, config.build.outDir, "main.cjs");
		},
		closeBundle() {
			const scriptPath = path.resolve(__dirname, "scripts/smoke-electron-main-cjs.mjs");
			const result = spawnSync(process.execPath, [scriptPath, mainBundlePath], {
				cwd: __dirname,
				encoding: "utf8",
			});

			if (result.status !== 0) {
				const details = [result.stdout, result.stderr].filter(Boolean).join("\n");
				const suffix = details ? `\n${details}` : "";
				throw new Error(`Electron main CJS smoke failed after Vite build.${suffix}`);
			}
		},
	};
}

/**
 * `FRAMELO_E2E_BUILD=1` (npm run build:e2e): the build the Playwright Electron suite runs. It is the
 * production build left unminified with inline source maps, so V8 coverage maps back to the
 * sources. Release builds never set it. It gets its own app root, dist-e2e/, so electron-builder
 * (which packages dist/ and dist-electron/) can never ship it. Its main and preload keep modern
 * syntax (`esnext`, as vitest and the renderer do): a lowered `a?.b` becomes a ternary that
 * coverage would count as two extra branches the source doesn't have.
 */
const E2E_BUILD = process.env.FRAMELO_E2E_BUILD === "1";
const E2E_APP_ROOT = "dist-e2e";
const e2eBuildOptions = E2E_BUILD
	? {
			sourcemap: "inline" as const,
			minify: false,
			target: "esnext",
			outDir: `${E2E_APP_ROOT}/dist-electron`,
		}
	: {};

/**
 * E2E build only: completes dist-e2e/ as an app root laid out like the repo (package.json, dist/,
 * dist-electron/, public/, electron/native/bin/). Electron's app path is the folder holding
 * package.json, and the unpackaged app reads its assets and native helpers from there. They are
 * copies, not symlinks, because the app checks reads against realpaths; APFS clones them.
 */
function e2eAppRootPlugin(): Plugin {
	return {
		name: "framelo-e2e-app-root",
		apply: "build",
		closeBundle() {
			const appRoot = path.resolve(__dirname, E2E_APP_ROOT);
			fs.copyFileSync(
				path.resolve(__dirname, "package.json"),
				path.join(appRoot, "package.json"),
			);
			for (const dir of ["public", "electron/native/bin"]) {
				const target = path.join(appRoot, dir);
				fs.rmSync(target, { recursive: true, force: true });
				fs.cpSync(path.resolve(__dirname, dir), target, {
					recursive: true,
					mode: fs.constants.COPYFILE_FICLONE,
				});
			}
		},
	};
}

/** Dev only: launch a Framelo-branded Electron.app so the Dock shows Framelo, not Electron. */
function brandedDevElectronPlugin(): Plugin {
	return {
		name: "framelo-branded-dev-electron",
		apply: "serve",
		configResolved() {
			const distDir = prepareDevElectronBundle();
			if (!distDir) return;
			process.env.ELECTRON_OVERRIDE_DIST_PATH = distDir;
			process.env.FRAMELO_DEV_BUNDLE = "1";
		},
	};
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
	plugins: [
		react(),
		...(E2E_BUILD ? [e2eAppRootPlugin()] : []),
		...(mode === "ui" || process.env.FRAMELO_RENDERER_ONLY === "1"
			? []
			: [
					brandedDevElectronPlugin(),
					electron({
						main: {
							// Shortcut of `build.lib.entry`.
							entry: "electron/main.ts",
							vite: {
								build: {
									...e2eBuildOptions,
									lib: {
										entry: "electron/main.ts",
										// The format is set by electronMainCjsOnlyPlugin.
										fileName: (_format, entryName) => `${entryName}.cjs`,
									},
									rollupOptions: {
										external: ["ffmpeg-static"],
										output: {
											inlineDynamicImports: true,
											entryFileNames: "[name].cjs",
											chunkFileNames: "[name]-[hash].cjs",
										},
									},
								},
								plugins: [
									electronMainCjsOnlyPlugin(),
									electronMainCjsGuardPlugin(),
								],
							},
						},
						preload: {
							// Shortcut of `build.rollupOptions.input`.
							// Preload scripts may contain Web assets, so use the `build.rollupOptions.input` instead `build.lib.entry`.
							input: path.join(__dirname, "electron/preload.ts"),
							vite: { build: e2eBuildOptions },
						},
						// Polyfill the Electron and Node.js API for the renderer process.
						// If you want to use Node.js in the renderer process, enable `nodeIntegration` in the main process.
						// See https://github.com/electron-vite/vite-plugin-electron-renderer
						renderer:
							process.env.NODE_ENV === "test"
								? // https://github.com/electron-vite/vite-plugin-electron-renderer/issues/78#issuecomment-2053600808
									undefined
								: {},
					}),
				]),
	],
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "src"),
		},
	},
	optimizeDeps: {
		entries: ["index.html"],
		// React Aria imports this CommonJS shim through its ESM collection modules.
		include: ["use-sync-external-store/shim"],
	},
	build: {
		outDir: E2E_BUILD ? `${E2E_APP_ROOT}/dist` : "dist",
		target: "esnext",
		minify: E2E_BUILD ? false : "terser",
		sourcemap: E2E_BUILD ? "inline" : false,
		terserOptions: {
			compress: {
				drop_console: true,
				drop_debugger: true,
				pure_funcs: ["console.log", "console.debug"],
			},
		},
		rollupOptions: {
			output: {
				manualChunks: {
					"react-vendor": ["react", "react-dom"],
					"video-processing": ["mediabunny", "@fix-webm-duration/fix"],
				},
			},
		},
		chunkSizeWarningLimit: 1000,
	},
}));
