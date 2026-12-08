import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SUPPORT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SUPPORT_DIR, "../../..");
/** Where `npm run build:e2e` puts the app (vite.config.ts): package.json, dist/, dist-electron/… */
export const E2E_APP_ROOT = path.join(REPO_ROOT, "dist-e2e");
const FIXTURES_DIR = path.resolve(SUPPORT_DIR, "../fixtures");

/**
 * A throwaway Framelo profile: the app's user data (settings, recordings, projects) and folders
 * for a test's own media and exports, all under one temp dir. Relaunching with the same profile
 * keeps everything the previous launch saved.
 */
export class FrameloProfile {
	private constructor(readonly root: string) {}

	static async create(): Promise<FrameloProfile> {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-e2e-"));
		const profile = new FrameloProfile(root);
		await Promise.all(
			[profile.userDataDir, profile.mediaDir, profile.exportsDir].map((dir) =>
				fs.mkdir(dir, { recursive: true }),
			),
		);
		return profile;
	}

	/** Chromium's --user-data-dir, which Electron also uses for app.getPath("userData"). */
	get userDataDir(): string {
		return path.join(this.root, "user-data");
	}

	/** Where the app keeps recordings (electron/appPaths.ts). */
	get recordingsDir(): string {
		return path.join(this.userDataDir, "recordings");
	}

	/** Where the app saves projects by default (electron/ipc/project/manager.ts). */
	get projectsDir(): string {
		return path.join(this.recordingsDir, "Projects");
	}

	/** Media a test brings in, outside the app's folders (like a file in ~/Movies). */
	get mediaDir(): string {
		return path.join(this.root, "media");
	}

	get exportsDir(): string {
		return path.join(this.root, "exports");
	}

	/** Copies a file from tests/e2e/fixtures, with its `.cursor.json` sidecar if it has one. */
	async addMedia(fixtureName: string, as = fixtureName): Promise<string> {
		const target = path.join(this.mediaDir, as);
		await fs.copyFile(path.join(FIXTURES_DIR, fixtureName), target);
		const cursorSidecar = path.join(FIXTURES_DIR, `${fixtureName}.cursor.json`);
		if (await exists(cursorSidecar)) await fs.copyFile(cursorSidecar, `${target}.cursor.json`);
		return target;
	}

	async dispose(): Promise<void> {
		await fs.rm(this.root, { recursive: true, force: true });
	}
}

export async function exists(filePath: string): Promise<boolean> {
	return fs.access(filePath).then(
		() => true,
		() => false,
	);
}

/** Files directly in `dir` (none if it doesn't exist). */
export async function listFiles(dir: string): Promise<string[]> {
	const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
	return entries.filter((entry) => entry.isFile()).map((entry) => path.join(dir, entry.name));
}
