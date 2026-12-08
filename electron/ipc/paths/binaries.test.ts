import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("native helper binaries", () => {
	const arch = process.arch === "arm64" ? "darwin-arm64" : "darwin-x64";
	let root: string;
	let sourcePath: string;
	let prebundledPath: string;
	let compiledPath: string;
	let execFile: ReturnType<typeof vi.fn>;

	async function writeFileAt(filePath: string, mtimeSeconds: number, mode = 0o755) {
		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(filePath, "x", { mode });
		await fs.utimes(filePath, mtimeSeconds, mtimeSeconds);
	}

	// The compiler never runs: execFile is a stub that reports success or the given failure.
	async function loadBinaries(isPackaged: boolean) {
		vi.resetModules();
		vi.doMock("electron", () => ({
			app: {
				isPackaged,
				getAppPath: () => path.join(root, "app"),
				getPath: () => path.join(root, "userData"),
			},
		}));
		vi.doMock("node:child_process", () => ({ execFile }));
		vi.doMock("../../e2eGuard", () => ({ assertNativeHelperAllowed: () => {} }));
		return import("./binaries");
	}

	beforeEach(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-native-helpers-"));
		sourcePath = path.join(
			root,
			"app",
			"electron",
			"native",
			"ScreenCaptureKitWindowList.swift",
		);
		prebundledPath = path.join(
			root,
			"app",
			"electron",
			"native",
			"bin",
			arch,
			"framelo-window-list",
		);
		compiledPath = path.join(root, "userData", "native-tools", "framelo-window-list");
		execFile = vi.fn((_file, _args, _options, callback) =>
			callback(null, { stdout: "", stderr: "" }),
		);
	});

	afterEach(async () => {
		vi.doUnmock("electron");
		vi.doUnmock("node:child_process");
		vi.doUnmock("../../e2eGuard");
		vi.resetModules();
		await fs.rm(root, { recursive: true, force: true });
	});

	it("uses the prebundled helper in a packaged app, and fails clearly when it is missing", async () => {
		const { ensureNativeWindowListBinary } = await loadBinaries(true);
		await expect(ensureNativeWindowListBinary()).rejects.toThrow("missing from this app build");

		await writeFileAt(prebundledPath, 1_000);
		await expect(ensureNativeWindowListBinary()).resolves.toBe(prebundledPath);
		expect(execFile).not.toHaveBeenCalled();
	});

	it("uses the prebundled helper in development while it is newer than its source", async () => {
		await writeFileAt(sourcePath, 1_000);
		await writeFileAt(prebundledPath, 2_000);
		const { ensureNativeWindowListBinary } = await loadBinaries(false);

		await expect(ensureNativeWindowListBinary()).resolves.toBe(prebundledPath);
		expect(execFile).not.toHaveBeenCalled();
	});

	it("compiles an edited source once, then reuses the compiled helper", async () => {
		await writeFileAt(prebundledPath, 1_000);
		await writeFileAt(sourcePath, 2_000);
		const { ensureNativeWindowListBinary } = await loadBinaries(false);

		await expect(ensureNativeWindowListBinary()).resolves.toBe(compiledPath);
		expect(execFile).toHaveBeenCalledWith(
			"/usr/bin/xcrun",
			["swiftc", "-O", "-wmo", sourcePath, "-o", compiledPath],
			expect.anything(),
			expect.any(Function),
		);

		await writeFileAt(compiledPath, 3_000);
		execFile.mockClear();
		await expect(ensureNativeWindowListBinary()).resolves.toBe(compiledPath);
		expect(execFile).not.toHaveBeenCalled();
	});

	it("compiles every Swift file of a helper directory together, and recompiles when one changes", async () => {
		const sourceDirectory = path.join(
			root,
			"app",
			"electron",
			"native",
			"ScreenCaptureKitRecorder",
		);
		const helperPath = path.join(
			root,
			"userData",
			"native-tools",
			"framelo-screencapturekit-helper",
		);
		await writeFileAt(path.join(sourceDirectory, "main.swift"), 1_000);
		await writeFileAt(path.join(sourceDirectory, "AudioSamples.swift"), 1_000);
		await writeFileAt(path.join(sourceDirectory, "README.txt"), 1_000);
		await writeFileAt(
			path.join(
				root,
				"app",
				"electron",
				"native",
				"bin",
				arch,
				"framelo-screencapturekit-helper",
			),
			3_000,
		);
		await fs.utimes(sourceDirectory, 1_000, 1_000);
		const { ensureNativeCaptureHelperBinary } = await loadBinaries(false);

		await expect(ensureNativeCaptureHelperBinary()).resolves.toContain(path.join("bin", arch));
		expect(execFile).not.toHaveBeenCalled();

		await writeFileAt(path.join(sourceDirectory, "main.swift"), 4_000);
		await expect(ensureNativeCaptureHelperBinary()).resolves.toBe(helperPath);
		expect(execFile).toHaveBeenCalledWith(
			"/usr/bin/xcrun",
			[
				"swiftc",
				"-O",
				"-wmo",
				path.join(sourceDirectory, "AudioSamples.swift"),
				path.join(sourceDirectory, "main.swift"),
				"-o",
				helperPath,
			],
			expect.anything(),
			expect.any(Function),
		);
	});

	it("reports the compiler's output when compiling fails", async () => {
		await writeFileAt(sourcePath, 2_000);
		execFile.mockImplementation((_file, _args, _options, callback) =>
			callback(
				Object.assign(new Error("exit 1"), { stderr: "error: expected '}'\n", stdout: "" }),
			),
		);
		const { ensureNativeWindowListBinary } = await loadBinaries(false);

		await expect(ensureNativeWindowListBinary()).rejects.toThrow("error: expected '}'");
	});

	it("explains a missing source when there is nothing to compile from", async () => {
		const { ensureNativeWindowListBinary } = await loadBinaries(false);

		await expect(ensureNativeWindowListBinary()).rejects.toThrow(
			"native ScreenCaptureKit window list helper source is unavailable",
		);
	});
});

describe("native helper path resolution", () => {
	const appPath = path.join("/Applications", "Framelo.app", "Contents", "Resources", "app.asar");

	beforeEach(() => {
		vi.resetModules();
		vi.doMock("electron", () => ({
			app: {
				isPackaged: true,
				getAppPath: () => appPath,
			},
		}));
	});

	afterEach(() => {
		vi.resetModules();
		vi.doUnmock("electron");
	});

	it("resolves prebundled helpers from the unpacked darwin arch directory", async () => {
		const { getPrebundledNativeHelperPath } = await import("./binaries");

		expect(getPrebundledNativeHelperPath("framelo-window-list")).toBe(
			path.join(
				"/Applications",
				"Framelo.app",
				"Contents",
				"Resources",
				"app.asar.unpacked",
				"electron",
				"native",
				"bin",
				process.arch === "arm64" ? "darwin-arm64" : "darwin-x64",
				"framelo-window-list",
			),
		);
	});
});
