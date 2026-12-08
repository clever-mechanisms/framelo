import { execFile } from "node:child_process";
import { existsSync, constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { assertNativeHelperAllowed } from "../../e2eGuard";
import { ipcState, setNativeHelperMigrationPromise } from "../../ipcCore/state";

const execFileAsync = promisify(execFile);

/**
 * Resolve a path within the app bundle, handling asar unpacking in production.
 * Files listed in asarUnpack are extracted to app.asar.unpacked/ and must be
 * accessed via that path instead of the asar virtual filesystem.
 */
function resolveUnpackedAppPath(...segments: string[]): string {
	const base = app.getAppPath();
	const resolved = path.join(base, ...segments);
	if (app.isPackaged) {
		return resolved.replace(/\.asar\//, ".asar.unpacked/");
	}
	return resolved;
}

/** A directory: every `.swift` file in it is compiled into the helper (see `listSwiftSources`). */
function getNativeCaptureHelperSourcePath(): string {
	return resolveUnpackedAppPath("electron", "native", "ScreenCaptureKitRecorder");
}

function getNativeArchTag(): string {
	return process.arch === "arm64" ? "darwin-arm64" : "darwin-x64";
}

export function getPrebundledNativeHelperPath(binaryName: string): string {
	return resolveUnpackedAppPath("electron", "native", "bin", getNativeArchTag(), binaryName);
}

export function getBundledWhisperExecutableCandidates(): string[] {
	return ["whisper-cli", "whisper-cpp", "whisper", "main"].map((binaryName) =>
		getPrebundledNativeHelperPath(binaryName),
	);
}

export function getNativeCaptureHelperBinaryPath(): string {
	return path.join(app.getPath("userData"), "native-tools", "framelo-screencapturekit-helper");
}

function getNativeCursorMonitorSourcePath(): string {
	return resolveUnpackedAppPath("electron", "native", "NativeCursorMonitor");
}

function getNativeCursorMonitorBinaryPath(): string {
	return path.join(app.getPath("userData"), "native-tools", "framelo-native-cursor-monitor");
}

function getNativeWindowListSourcePath(): string {
	return resolveUnpackedAppPath("electron", "native", "ScreenCaptureKitWindowList.swift");
}

function getNativeWindowListBinaryPath(): string {
	return path.join(app.getPath("userData"), "native-tools", "framelo-window-list");
}

async function migrateLegacyNativeHelperBinaries(): Promise<void> {
	const legacyToCurrentPaths: Array<[string, string]> = [
		[
			path.join(
				app.getPath("userData"),
				"native-tools",
				"openscreen-screencapturekit-helper",
			),
			getNativeCaptureHelperBinaryPath(),
		],
		[
			path.join(app.getPath("userData"), "native-tools", "openscreen-window-list"),
			getNativeWindowListBinaryPath(),
		],
		[
			path.join(app.getPath("userData"), "native-tools", "openscreen-native-cursor-monitor"),
			getNativeCursorMonitorBinaryPath(),
		],
	];

	for (const [legacyPath, currentPath] of legacyToCurrentPaths) {
		if (legacyPath === currentPath || existsSync(currentPath) || !existsSync(legacyPath)) {
			continue;
		}

		try {
			await fs.mkdir(path.dirname(currentPath), { recursive: true });
			await fs.rename(legacyPath, currentPath);
		} catch (error) {
			console.warn("[native-tools] Failed to migrate helper binary", {
				legacyPath,
				currentPath,
				error,
			});
		}
	}
}

async function ensureNativeHelperMigration(): Promise<void> {
	if (!ipcState.nativeHelperMigrationPromise) {
		setNativeHelperMigrationPromise(
			migrateLegacyNativeHelperBinaries().catch((error) => {
				setNativeHelperMigrationPromise(null);
				throw error;
			}),
		);
	}

	return ipcState.nativeHelperMigrationPromise!;
}

/**
 * A helper's Swift sources: the file itself, or every `.swift` file in its directory (sorted),
 * compiled together as one module. `scripts/build-native-helpers.mjs` reads them the same way.
 */
async function listSwiftSources(sourcePath: string): Promise<string[]> {
	if (!(await fs.stat(sourcePath)).isDirectory()) {
		return [sourcePath];
	}
	const names = await fs.readdir(sourcePath);
	return names
		.filter((name) => name.endsWith(".swift"))
		.sort((a, b) => a.localeCompare(b))
		.map((name) => path.join(sourcePath, name));
}

/**
 * When the helper's source last changed (ms). For a directory that is its newest file, or the
 * directory itself, whose time changes when a file is added or removed.
 */
async function sourceModifiedAt(sourcePath: string): Promise<number> {
	const sources = await listSwiftSources(sourcePath);
	const stats = await Promise.all([sourcePath, ...sources].map((file) => fs.stat(file)));
	return Math.max(...stats.map((stat) => stat.mtimeMs));
}

/**
 * The prebundled helper when it should be used as-is: always in a packaged app (which has no
 * compiler to fall back to), in development only while it is newer than its source.
 */
async function findUsablePrebundledHelper(
	sourcePath: string,
	label: string,
	prebundledBinaryName: string,
): Promise<string | null> {
	const prebundledPath = getPrebundledNativeHelperPath(prebundledBinaryName);
	try {
		await fs.access(prebundledPath, fsConstants.X_OK);
		if (app.isPackaged) {
			return prebundledPath;
		}
		const [sourceMtimeMs, prebundledStat] = await Promise.all([
			sourceModifiedAt(sourcePath),
			fs.stat(prebundledPath),
		]);
		return prebundledStat.mtimeMs >= sourceMtimeMs ? prebundledPath : null;
	} catch {
		if (app.isPackaged) {
			throw new Error(
				`${label} is missing from this app build (${prebundledPath}). Reinstall or update the app.`,
			);
		}
		return null;
	}
}

/** Whether the compiled helper is missing or older than its source. */
async function isCompiledHelperOutdated(sourcePath: string, binaryPath: string, label: string) {
	try {
		const [sourceMtimeMs, binaryStat] = await Promise.all([
			sourceModifiedAt(sourcePath),
			fs.stat(binaryPath).catch(() => null),
		]);
		return !binaryStat || sourceMtimeMs > binaryStat.mtimeMs;
	} catch (error) {
		throw new Error(`${label} source is unavailable: ${String(error)}`);
	}
}

/** `-wmo` optimises the sources as one unit, as a single-file helper always was. */
async function compileSwiftHelper(sourcePath: string, binaryPath: string, label: string) {
	const sources = await listSwiftSources(sourcePath);
	try {
		await execFileAsync(
			"/usr/bin/xcrun",
			["swiftc", "-O", "-wmo", ...sources, "-o", binaryPath],
			{ encoding: "utf8", timeout: 120000 },
		);
	} catch (error) {
		const err = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
		const details = [err.stderr, err.stdout].filter(Boolean).join("\n").trim();
		throw new Error(details || `Failed to compile ${label}`);
	}
}

/** The helper's executable: the prebundled one, else one compiled (when outdated) from source. */
async function ensureSwiftHelperBinary(
	sourcePath: string,
	binaryPath: string,
	label: string,
	prebundledBinaryName: string,
): Promise<string> {
	assertNativeHelperAllowed(label);
	const prebundledPath = await findUsablePrebundledHelper(
		sourcePath,
		label,
		prebundledBinaryName,
	);
	if (prebundledPath) {
		return prebundledPath;
	}

	await fs.mkdir(path.dirname(binaryPath), { recursive: true });
	if (await isCompiledHelperOutdated(sourcePath, binaryPath, label)) {
		await compileSwiftHelper(sourcePath, binaryPath, label);
	}
	return binaryPath;
}

export async function ensureNativeCaptureHelperBinary(): Promise<string> {
	await ensureNativeHelperMigration();
	return ensureSwiftHelperBinary(
		getNativeCaptureHelperSourcePath(),
		getNativeCaptureHelperBinaryPath(),
		"native ScreenCaptureKit helper",
		"framelo-screencapturekit-helper",
	);
}

export async function ensureNativeWindowListBinary(): Promise<string> {
	await ensureNativeHelperMigration();
	return ensureSwiftHelperBinary(
		getNativeWindowListSourcePath(),
		getNativeWindowListBinaryPath(),
		"native ScreenCaptureKit window list helper",
		"framelo-window-list",
	);
}

export async function ensureNativeCursorMonitorBinary(): Promise<string> {
	await ensureNativeHelperMigration();
	return ensureSwiftHelperBinary(
		getNativeCursorMonitorSourcePath(),
		getNativeCursorMonitorBinaryPath(),
		"native cursor monitor helper",
		"framelo-native-cursor-monitor",
	);
}
