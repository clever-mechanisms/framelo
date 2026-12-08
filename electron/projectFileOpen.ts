import path from "node:path";
import { fileURLToPath } from "node:url";

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/lib.rs
// (RunEvent::Opened and the startup open queue). Files the OS hands over before the app can show
// an editor are held, then opened once it is ready.

/** True for a path or file URL whose extension is one of `extensions` (without dots). */
export function isProjectFileArg(arg: string, extensions: readonly string[]): boolean {
	const extension = path.extname(arg).slice(1).toLowerCase();
	return extension.length > 0 && extensions.includes(extension);
}

/**
 * Finds the project file in a command line (`Framelo demo.frame`). Flags are skipped,
 * `file://` URLs become paths and relative paths resolve against `workingDirectory`. The last
 * project argument wins.
 */
export function findProjectFileArg(
	argv: readonly string[],
	extensions: readonly string[],
	workingDirectory = process.cwd(),
): string | null {
	for (let index = argv.length - 1; index >= 0; index--) {
		const arg = argv[index];
		if (!arg || arg.startsWith("-")) continue;
		let filePath = arg;
		if (/^file:\/\//i.test(arg)) {
			try {
				filePath = fileURLToPath(arg);
			} catch {
				continue;
			}
		}
		if (!isProjectFileArg(filePath, extensions)) continue;
		return path.resolve(workingDirectory, filePath);
	}
	return null;
}

/**
 * Holds requested project files until `markReady`, then opens them one at a time. A project
 * requested while another is still opening replaces any earlier queued one, because the editor
 * shows a single project.
 */
export function createProjectFileOpenQueue(
	open: (filePath: string) => Promise<void> | void,
	onError: (error: unknown, filePath: string) => void = () => undefined,
) {
	let ready = false;
	let opening = false;
	let pending: string | null = null;

	const drain = async () => {
		if (!ready || opening) return;
		opening = true;
		try {
			while (pending) {
				const next = pending;
				pending = null;
				try {
					await open(next);
				} catch (error) {
					onError(error, next);
				}
			}
		} finally {
			opening = false;
		}
	};

	return {
		request(filePath: string) {
			pending = filePath;
			return drain();
		},
		markReady() {
			ready = true;
			return drain();
		},
		hasPending() {
			return pending !== null;
		},
		/** True while a project waits for `markReady` or is still opening. */
		isBusy() {
			return opening || pending !== null;
		},
	};
}
