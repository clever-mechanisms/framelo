// Absolute paths for the command-line tools the build and dev scripts run. Scripts never
// look tools up on PATH, so a directory early in PATH cannot substitute one.
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";

/** Tools that ship with macOS, at their fixed system locations. */
export const MACOS_TOOLS = Object.freeze({
	codesign: "/usr/bin/codesign",
	ditto: "/usr/bin/ditto",
	git: "/usr/bin/git",
	hdiutil: "/usr/bin/hdiutil",
	iconutil: "/usr/bin/iconutil",
	lipo: "/usr/bin/lipo",
	otool: "/usr/bin/otool",
	plutil: "/usr/bin/plutil",
	sips: "/usr/bin/sips",
	spctl: "/usr/sbin/spctl",
	syspolicyCheck: "/usr/bin/syspolicy_check",
	tar: "/usr/bin/tar",
	// Runs Xcode toolchain tools (`xcrun swiftc …`) from the selected developer directory.
	xcrun: "/usr/bin/xcrun",
});

/** Homebrew's bin directories: Apple silicon, then Intel. */
/** Homebrew (Apple silicon, Intel) and MacPorts install locations for developer tools. */
export const HOMEBREW_BIN_DIRECTORIES = Object.freeze([
	"/opt/homebrew/bin",
	"/usr/local/bin",
	"/opt/local/bin",
]);

/** `<TOOL>_PATH` (e.g. `CMAKE_PATH`): an explicit absolute path for a tool installed elsewhere. */
function toolPathOverride(name) {
	const value = process.env[`${name.toUpperCase().replaceAll("-", "_")}_PATH`];
	return value && path.isAbsolute(value) ? value : null;
}

export function isExecutableFile(filePath) {
	try {
		accessSync(filePath, constants.X_OK);
		return statSync(filePath).isFile();
	} catch {
		return false;
	}
}

/**
 * Returns the first executable of `name` in the Homebrew bin directories, then in
 * `extraCandidates` (absolute paths), or null when none is installed.
 */
export function findInstalledTool(
	name,
	{ extraCandidates = [], isExecutable = isExecutableFile } = {},
) {
	const override = toolPathOverride(name);
	const candidates = [
		...(override ? [override] : []),
		...HOMEBREW_BIN_DIRECTORIES.map((directory) => path.join(directory, name)),
		...extraCandidates,
	];
	return candidates.find((candidate) => isExecutable(candidate)) ?? null;
}

/** Like findInstalledTool, but throws an error naming where it looked when `name` is missing. */
export function requireInstalledTool(name, options = {}) {
	const toolPath = findInstalledTool(name, options);
	if (toolPath) {
		return toolPath;
	}
	const searched = [...HOMEBREW_BIN_DIRECTORIES, ...(options.extraCandidates ?? [])].join(", ");
	throw new Error(
		`${name} was not found in ${searched}. Install it with \`brew install ${name}\`, or set ` +
			`${name.toUpperCase().replaceAll("-", "_")}_PATH to its absolute path.`,
	);
}
