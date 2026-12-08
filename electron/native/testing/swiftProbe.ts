import {
	execFile,
	type SpawnSyncOptions,
	type SpawnSyncReturns,
	spawnSync,
} from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const XCRUN = "/usr/bin/xcrun";
/** Shared by every probe (swiftc locks it), so system modules are built once, not per probe. */
const moduleCachePath = join(tmpdir(), "framelo-swift-probe-module-cache");

/** Whether `xcrun swiftc` works here (macOS with the Xcode command line tools). */
export const swiftcAvailable =
	process.platform === "darwin" &&
	spawnSync(XCRUN, ["swiftc", "--version"], { encoding: "utf8", timeout: 60_000 }).status === 0;

const recorderDirectory = fileURLToPath(new URL("../ScreenCaptureKitRecorder/", import.meta.url));

/** The path of one of the capture helper's source files, e.g. `CaptureTiming.swift`. */
export function recorderSourcePath(file: string): string {
	return join(recorderDirectory, file);
}

export type SwiftProbe = {
	directory: string;
	run: (args?: string[], options?: SpawnSyncOptions) => SpawnSyncReturns<string>;
	/** Runs the probe and returns its stdout; throws when it does not exit with 0. */
	output: (args?: string[], options?: SpawnSyncOptions) => string;
	dispose: () => void;
};

/**
 * Compiles some of the capture helper's source files with a test `main.swift` into a
 * temporary directory. Probes exercise pure logic and AVFoundation writers only: they
 * must never call ScreenCaptureKit, AVCaptureDevice or CGWindowList, which could ask for
 * screen, microphone or camera access. Compiling is asynchronous, so a slow build does not
 * block the test worker.
 */
export async function compileSwiftProbe(
	name: string,
	files: string[],
	main: string,
): Promise<SwiftProbe> {
	const directory = mkdtempSync(join(tmpdir(), `framelo-${name}-`));
	const mainPath = join(directory, "main.swift");
	const executable = join(directory, name);
	writeFileSync(mainPath, main);
	try {
		await execFileAsync(
			XCRUN,
			[
				"swiftc",
				"-module-cache-path",
				moduleCachePath,
				...files.map(recorderSourcePath),
				mainPath,
				"-o",
				executable,
			],
			{ encoding: "utf8", timeout: 240_000, maxBuffer: 16 * 1024 * 1024 },
		);
	} catch (error) {
		rmSync(directory, { recursive: true, force: true });
		const stderr = (error as { stderr?: string }).stderr;
		throw new Error(stderr || `swiftc failed for ${name}: ${String(error)}`);
	}
	const run = (args: string[] = [], options: SpawnSyncOptions = {}) =>
		spawnSync(executable, args, { timeout: 60_000, ...options, encoding: "utf8" });
	return {
		directory,
		run,
		output: (args, options) => {
			const result = run(args, options);
			if (result.status !== 0) {
				throw new Error(`${name} exited with ${result.status}: ${result.stderr}`);
			}
			return result.stdout;
		},
		dispose: () => rmSync(directory, { recursive: true, force: true }),
	};
}
