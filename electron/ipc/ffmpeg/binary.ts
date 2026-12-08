import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { app } from "electron";
import { getSystemBinaryCandidates, SYSTEM_BINARY_DIRECTORIES } from "../paths/systemBinaries";

const nodeRequire = createRequire(import.meta.url);

const SYSTEM_BINARY_LOCATIONS = SYSTEM_BINARY_DIRECTORIES.join(", ");

const binaryRunProblems = new Map<string, string | null>();
const BINARY_RUN_CHECK_TIMEOUT_MS = 5_000;

/**
 * Returns why the binary at `binaryPath` cannot run, or null when it runs.
 * A bundled binary can exist but still fail to start (missing execute bit,
 * noexec mount, wrong architecture), so we run `-version` once and cache it.
 * The check is synchronous like the rest of the lookup; SIGKILL on timeout
 * bounds how long a hung binary can block it.
 */
export function getBinaryRunProblem(binaryPath: string): string | null {
	const cached = binaryRunProblems.get(binaryPath);
	if (cached !== undefined) {
		return cached;
	}

	const result = spawnSync(binaryPath, ["-version"], {
		stdio: "ignore",
		timeout: BINARY_RUN_CHECK_TIMEOUT_MS,
		killSignal: "SIGKILL",
	});

	let problem: string | null = null;
	if (result.error) {
		problem = (result.error as NodeJS.ErrnoException).code ?? result.error.message;
	} else if (result.signal) {
		problem = `terminated by ${result.signal}`;
	} else if (result.status !== 0) {
		problem = `exited with code ${result.status}`;
	}

	if (problem) {
		console.warn(`[ffmpeg] ${binaryPath} cannot run (${problem})`);
	}
	binaryRunProblems.set(binaryPath, problem);
	return problem;
}

/** Where each *-static package keeps its binary path: the export itself, or a field of it. */
const FFMPEG_STATIC_EXPORT_PATHS: readonly string[][] = [[], ["default"]];
const FFPROBE_STATIC_EXPORT_PATHS: readonly string[][] = [
	[],
	["path"],
	["default"],
	["default", "path"],
];

function readExportPath(moduleExports: unknown, keys: readonly string[]): unknown {
	return keys.reduce<unknown>(
		(value, key) => (value as Record<string, unknown> | null | undefined)?.[key],
		moduleExports,
	);
}

function loadStaticBinaryPath(packageName: string, exportPaths: readonly string[][]) {
	try {
		const moduleExports = nodeRequire(packageName);
		for (const keys of exportPaths) {
			const value = readExportPath(moduleExports, keys);
			if (typeof value === "string") return value;
		}
	} catch {
		// The package is not available; fall through to a system binary.
	}
	return null;
}

function isExecutableFile(filePath: string): boolean {
	if (!existsSync(filePath)) {
		return false;
	}
	try {
		accessSync(filePath, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

function resolveSystemBinaryPath(binaryName: string): string | null {
	return getSystemBinaryCandidates([binaryName]).find(isExecutableFile) ?? null;
}

export function resolveSystemFfmpegBinaryPath(): string | null {
	return resolveSystemBinaryPath("ffmpeg");
}

export function resolveSystemFfprobeBinaryPath(): string | null {
	return resolveSystemBinaryPath("ffprobe");
}

/**
 * The bundled binary when it exists and runs (unpacked from the asar in a packaged app),
 * else the system one; throws with the reason when neither is usable.
 */
function resolveBinaryPath(
	binaryName: "ffmpeg" | "ffprobe",
	displayName: string,
	staticPath: string | null,
) {
	let bundledProblem: string | null = null;
	if (staticPath) {
		const bundledPath = app.isPackaged
			? staticPath.replace(/\.asar\//, ".asar.unpacked/")
			: staticPath;
		if (existsSync(bundledPath)) {
			bundledProblem = getBinaryRunProblem(bundledPath);
			if (!bundledProblem) {
				return bundledPath;
			}
		}
	}

	const systemPath = resolveSystemBinaryPath(binaryName);
	if (systemPath) {
		return systemPath;
	}

	throw new Error(
		bundledProblem
			? `Bundled ${displayName} cannot run (${bundledProblem}) and no system ${displayName} was found in ${SYSTEM_BINARY_LOCATIONS}.`
			: `${displayName} binary is unavailable. Install ${binaryName}-static for this platform or install ${binaryName} in ${SYSTEM_BINARY_LOCATIONS}.`,
	);
}

export function getFfmpegBinaryPath(): string {
	return resolveBinaryPath(
		"ffmpeg",
		"FFmpeg",
		loadStaticBinaryPath("ffmpeg-static", FFMPEG_STATIC_EXPORT_PATHS),
	);
}

export function getFfprobeBinaryPath(): string {
	return resolveBinaryPath(
		"ffprobe",
		"FFprobe",
		loadStaticBinaryPath("ffprobe-static", FFPROBE_STATIC_EXPORT_PATHS),
	);
}
