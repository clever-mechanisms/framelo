import path from "node:path";

/**
 * Directories where Homebrew (Apple silicon, then Intel), MacPorts and macOS install
 * command-line tools. Framelo looks for user-installed tools only here, never
 * on PATH, so a writable directory early in PATH cannot substitute a binary.
 */
export const SYSTEM_BINARY_DIRECTORIES = [
	"/opt/homebrew/bin",
	"/usr/local/bin",
	"/opt/local/bin",
	"/usr/bin",
] as const;

/**
 * Absolute paths to try, in order, for user-installed binaries: every
 * directory for the first name, then every directory for the next name.
 */
export function getSystemBinaryCandidates(binaryNames: readonly string[]): string[] {
	return binaryNames.flatMap((binaryName) =>
		SYSTEM_BINARY_DIRECTORIES.map((directory) => path.join(directory, binaryName)),
	);
}
