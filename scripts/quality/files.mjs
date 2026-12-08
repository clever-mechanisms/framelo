// Config loading, glob matching and source discovery for the quality checks.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", ".claude"]);

export function loadQualityConfig(root = REPO_ROOT) {
	return JSON.parse(fs.readFileSync(path.join(root, "quality.config.json"), "utf8"));
}

function expandBraces(pattern) {
	const match = /\{([^{}]*)\}/.exec(pattern);
	if (!match) return [pattern];
	const before = pattern.slice(0, match.index);
	const after = pattern.slice(match.index + match[0].length);
	return match[1].split(",").flatMap((option) => expandBraces(`${before}${option}${after}`));
}

// Glob wildcards and their RegExp source; the double-star forms come first so they win over `*`.
const GLOB_WILDCARDS = [
	["**/", "(?:.*/)?"],
	["**", ".*"],
	["*", "[^/]*"],
	["?", "[^/]"],
];

function escapeRegExpChar(char) {
	return char.replaceAll(/[.+^$()|[\]\\]/g, String.raw`\$&`);
}

function globBodyToRegExpSource(glob) {
	let source = "";
	let index = 0;
	while (index < glob.length) {
		const wildcard = GLOB_WILDCARDS.find(([pattern]) => glob.startsWith(pattern, index));
		if (wildcard) {
			source += wildcard[1];
			index += wildcard[0].length;
		} else {
			source += escapeRegExpChar(glob[index]);
			index += 1;
		}
	}
	return source;
}

/** Compiles a glob (`**`, `*`, `?`, `{a,b}`) to a RegExp matched against repo-relative paths. */
export function globToRegExp(glob) {
	const alternatives = expandBraces(glob).map(globBodyToRegExpSource);
	return new RegExp(`^(?:${alternatives.join("|")})$`);
}

export function createMatcher(globs = []) {
	const patterns = globs.map(globToRegExp);
	return (relativePath) => patterns.some((pattern) => pattern.test(relativePath));
}

/** The directory part of a glob before its first wildcard, used as the walk root. */
function globBase(glob) {
	const parts = glob.split("/");
	const firstWild = parts.findIndex((part) => /[*?{]/.test(part));
	return parts.slice(0, firstWild === -1 ? parts.length - 1 : firstWild).join("/");
}

function walkFiles(directory, root, onFile) {
	let entries;
	try {
		entries = fs.readdirSync(directory, { withFileTypes: true });
	} catch {
		return;
	}
	for (const entry of entries) {
		const absolute = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRECTORIES.has(entry.name)) walkFiles(absolute, root, onFile);
		} else if (entry.isFile()) {
			onFile(path.relative(root, absolute).split(path.sep).join("/"));
		}
	}
}

/** Lists repo-relative files matching `include` and not matching `exclude`, sorted. */
export function findFiles({ include, exclude = [] }, root = REPO_ROOT) {
	const isIncluded = createMatcher(include);
	const isExcluded = createMatcher(exclude);
	const bases = [...new Set(include.map(globBase))];
	const found = new Set();
	for (const base of bases) {
		walkFiles(path.join(root, base), root, (relative) => {
			if (isIncluded(relative) && !isExcluded(relative)) found.add(relative);
		});
	}
	return [...found].sort();
}

/** Newest modification time (ms) among files under the given repo-relative directories. */
export function newestMtime(directories, root = REPO_ROOT) {
	let newest = 0;
	for (const directory of directories) {
		walkFiles(path.join(root, directory), root, (relative) => {
			newest = Math.max(newest, fs.statSync(path.join(root, relative)).mtimeMs);
		});
	}
	return newest;
}
