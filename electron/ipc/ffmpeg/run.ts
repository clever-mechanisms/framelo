import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getFfmpegBinaryPath } from "./binary";

const execFileAsync = promisify(execFile);

/** Runs ffmpeg quietly (errors only, outputs overwritten) with a one-hour timeout. */
export async function runFfmpeg(args: string[], signal?: AbortSignal) {
	await execFileAsync(
		getFfmpegBinaryPath(),
		["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args],
		{ signal, timeout: 60 * 60 * 1000, maxBuffer: 1024 * 1024 },
	);
}
