import type { PathLike } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("bundled FFmpeg checks", () => {
	let tempRoot: string;
	let originalPath: string | undefined;

	async function writeScript(name: string, body: string, mode: number) {
		const scriptPath = path.join(tempRoot, name);
		await fs.writeFile(scriptPath, `#!/bin/sh\n${body}\n`);
		await fs.chmod(scriptPath, mode);
		return scriptPath;
	}

	async function importBinaryModule(bundledFfmpegPath?: string) {
		vi.resetModules();
		vi.doMock("electron", () => ({ app: { isPackaged: false } }));
		vi.doMock("node:module", () => ({
			createRequire: () => (id: string) => {
				if (id === "ffmpeg-static" && bundledFfmpegPath) {
					return bundledFfmpegPath;
				}
				throw new Error(`Cannot find module '${id}'`);
			},
		}));
		return import("./binary");
	}

	// Maps the fixed install locations to owned files; every other path,
	// including the unmapped install locations, resolves to a missing file.
	// Existence and execute permissions stay real.
	async function importWithCommonPaths(
		paths: Record<string, string>,
		bundledFfmpegPath?: string,
	) {
		const actualFs = await vi.importActual<typeof import("node:fs")>("node:fs");
		const missing = path.join(tempRoot, "missing-install-location");
		const resolve = (file: PathLike) => {
			const key = String(file);
			if (key in paths) {
				return paths[key];
			}
			return /^\/(opt\/homebrew|usr\/local|usr)\/bin\//.test(key) ? missing : file;
		};
		vi.doMock("node:fs", () => ({
			...actualFs,
			existsSync: (file: PathLike) => actualFs.existsSync(resolve(file)),
			accessSync: (file: PathLike, mode?: number) => actualFs.accessSync(resolve(file), mode),
		}));
		return importBinaryModule(bundledFfmpegPath);
	}

	beforeEach(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-ffmpeg-binary-"));
		originalPath = process.env.PATH;
	});

	afterEach(async () => {
		process.env.PATH = originalPath;
		vi.doUnmock("electron");
		vi.doUnmock("node:module");
		vi.doUnmock("node:fs");
		vi.resetModules();
		await fs.rm(tempRoot, { recursive: true, force: true });
	});

	it("accepts a binary that runs", async () => {
		const binaryPath = await writeScript("ffmpeg", "exit 0", 0o755);
		const { getBinaryRunProblem } = await importBinaryModule();

		expect(getBinaryRunProblem(binaryPath)).toBeNull();
	});

	it("explains why a binary cannot run", async () => {
		const notExecutable = await writeScript("no-exec-ffmpeg", "exit 0", 0o644);
		const failing = await writeScript("failing-ffmpeg", "exit 3", 0o755);
		const { getBinaryRunProblem } = await importBinaryModule();

		expect(getBinaryRunProblem(notExecutable)).toBe("EACCES");
		expect(getBinaryRunProblem(failing)).toBe("exited with code 3");
		expect(getBinaryRunProblem(path.join(tempRoot, "missing-ffmpeg"))).toBe("ENOENT");
	});

	it("stops waiting for a binary that hangs, even if it ignores SIGTERM", async () => {
		const hanging = await writeScript("hanging-ffmpeg", "trap '' TERM\nsleep 30", 0o755);
		const { getBinaryRunProblem } = await importBinaryModule();

		const startedAt = Date.now();
		expect(getBinaryRunProblem(hanging)).toBe("ETIMEDOUT");
		expect(Date.now() - startedAt).toBeLessThan(10_000);
	}, 15_000);

	it("checks each binary only once", async () => {
		const binaryPath = await writeScript("ffmpeg", "exit 0", 0o755);
		const { getBinaryRunProblem } = await importBinaryModule();

		expect(getBinaryRunProblem(binaryPath)).toBeNull();
		await fs.chmod(binaryPath, 0o644);
		expect(getBinaryRunProblem(binaryPath)).toBeNull();
	});

	it("falls back to an installed FFmpeg when the bundled binary cannot run", async () => {
		const bundledPath = await writeScript("bundled-ffmpeg", "exit 0", 0o644);
		const systemPath = await writeScript("system-ffmpeg", "exit 0", 0o755);
		const { getFfmpegBinaryPath } = await importWithCommonPaths(
			{ "/usr/bin/ffmpeg": systemPath },
			bundledPath,
		);

		expect(getFfmpegBinaryPath()).toBe("/usr/bin/ffmpeg");
	});

	it("never takes FFmpeg or FFprobe from PATH", async () => {
		await fs.mkdir(path.join(tempRoot, "bin"));
		await writeScript(path.join("bin", "ffmpeg"), "exit 0", 0o755);
		await writeScript(path.join("bin", "ffprobe"), "exit 0", 0o755);
		process.env.PATH = path.join(tempRoot, "bin");
		const { resolveSystemFfmpegBinaryPath, resolveSystemFfprobeBinaryPath } =
			await importWithCommonPaths({});

		expect(resolveSystemFfmpegBinaryPath()).toBeNull();
		expect(resolveSystemFfprobeBinaryPath()).toBeNull();
	});

	it("tries Homebrew, then /usr/local, then /usr/bin", async () => {
		const executable = await writeScript("valid", "exit 0", 0o755);
		const all = {
			"/opt/homebrew/bin/ffprobe": executable,
			"/usr/local/bin/ffprobe": executable,
			"/usr/bin/ffprobe": executable,
		};
		let resolved = await importWithCommonPaths(all);
		expect(resolved.resolveSystemFfprobeBinaryPath()).toBe("/opt/homebrew/bin/ffprobe");

		const { "/opt/homebrew/bin/ffprobe": _homebrew, ...withoutHomebrew } = all;
		resolved = await importWithCommonPaths(withoutHomebrew);
		expect(resolved.resolveSystemFfprobeBinaryPath()).toBe("/usr/local/bin/ffprobe");

		resolved = await importWithCommonPaths({ "/usr/bin/ffprobe": executable });
		expect(resolved.resolveSystemFfprobeBinaryPath()).toBe("/usr/bin/ffprobe");
	});

	it("skips a non-executable FFprobe", async () => {
		const notExecutable = await writeScript("non-executable-ffprobe", "exit 0", 0o644);
		const { resolveSystemFfprobeBinaryPath } = await importWithCommonPaths({
			"/opt/homebrew/bin/ffprobe": notExecutable,
		});

		expect(resolveSystemFfprobeBinaryPath()).toBeNull();
	});

	it.each([
		["the path itself", (binaryPath: string) => binaryPath],
		["{ path }", (binaryPath: string) => ({ path: binaryPath })],
		["{ default }", (binaryPath: string) => ({ default: binaryPath })],
		["{ default: { path } }", (binaryPath: string) => ({ default: { path: binaryPath } })],
	])("uses the bundled FFprobe when ffprobe-static exports %s", async (_shape, exportOf) => {
		const bundledPath = await writeScript("bundled-ffprobe", "exit 0", 0o755);
		vi.resetModules();
		vi.doMock("electron", () => ({ app: { isPackaged: false } }));
		vi.doMock("node:module", () => ({
			createRequire: () => (id: string) => {
				if (id === "ffprobe-static") return exportOf(bundledPath);
				throw new Error(`Cannot find module '${id}'`);
			},
		}));
		const { getFfprobeBinaryPath } = await import("./binary");

		expect(getFfprobeBinaryPath()).toBe(bundledPath);
	});

	it("keeps using the bundled binary when it runs", async () => {
		const bundledPath = await writeScript("bundled-ffmpeg", "exit 0", 0o755);
		const { getFfmpegBinaryPath } = await importBinaryModule(bundledPath);

		expect(getFfmpegBinaryPath()).toBe(bundledPath);
	});

	it.each([
		false,
		true,
	])("skips a non-executable common path (bundled present: %s)", async (bundledPresent) => {
		const notExecutable = await writeScript("non-executable-ffmpeg", "exit 0", 0o644);
		const executable = await writeScript("valid-ffmpeg", "exit 0", 0o755);
		const { getFfmpegBinaryPath } = await importWithCommonPaths(
			{
				"/opt/homebrew/bin/ffmpeg": notExecutable,
				"/usr/local/bin/ffmpeg": executable,
				"/usr/bin/ffmpeg": path.join(tempRoot, "missing"),
			},
			bundledPresent ? notExecutable : undefined,
		);

		expect(getFfmpegBinaryPath()).toBe("/usr/local/bin/ffmpeg");
	});

	it("reports unavailable when common paths contain only a non-executable candidate", async () => {
		const notExecutable = await writeScript("non-executable-ffmpeg", "exit 0", 0o644);
		const { getFfmpegBinaryPath } = await importWithCommonPaths({
			"/opt/homebrew/bin/ffmpeg": notExecutable,
			"/usr/local/bin/ffmpeg": path.join(tempRoot, "missing-local"),
			"/usr/bin/ffmpeg": path.join(tempRoot, "missing-system"),
		});

		expect(() => getFfmpegBinaryPath()).toThrow("FFmpeg binary is unavailable");
	});
});
