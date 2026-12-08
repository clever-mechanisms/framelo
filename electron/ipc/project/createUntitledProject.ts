import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
	PROJECT_FILE_EXTENSION,
	PROJECT_FILE_EXTENSIONS,
} from "../../../src/lib/projectFileExtension";

const DEFAULT_UNTITLED_NAME = "Untitled Project";
const MAX_NAME_LENGTH = 120;
const UNSAFE_FILE_NAME_CHARACTERS = new Set(["<", ">", ":", '"', "/", "\\", "|", "?", "*"]);

/** `value` without trailing dots and whitespace (a scan, so long runs can't backtrack). */
function trimTrailingDotsAndSpaces(value: string) {
	let end = value.length;
	while (end > 0 && (value[end - 1] === "." || /\s/.test(value[end - 1]))) end--;
	return value.slice(0, end);
}

/**
 * The file name (without extension) for a new project: the renderer's translated "Untitled
 * Project", stripped of characters that are not allowed in file names on any platform.
 */
export function getUntitledProjectBaseName(name: unknown) {
	if (typeof name !== "string") return DEFAULT_UNTITLED_NAME;
	const cleaned = Array.from(name)
		.filter((char) => (char.codePointAt(0) ?? 0) >= 32 && char !== "\x7f")
		.filter((char) => !UNSAFE_FILE_NAME_CHARACTERS.has(char))
		.join("")
		.replaceAll(/\s+/g, " ")
		.trim()
		.replace(/^\.+/, "")
		.slice(0, MAX_NAME_LENGTH);
	return trimTrailingDotsAndSpaces(cleaned) || DEFAULT_UNTITLED_NAME;
}

async function hasProjectNamed(directory: string, name: string) {
	for (const extension of PROJECT_FILE_EXTENSIONS) {
		if (extension === PROJECT_FILE_EXTENSION) continue;
		const exists = await fs.access(path.join(directory, `${name}.${extension}`)).then(
			() => true,
			() => false,
		);
		if (exists) return true;
	}
	return false;
}

/** Publish a complete new project without overwriting a concurrent or existing save. */
export async function createUntitledProject(
	directory: string,
	contents: string,
	baseName: string = DEFAULT_UNTITLED_NAME,
) {
	await fs.mkdir(directory, { recursive: true });
	const temporary = path.join(directory, `.framelo-new-${randomUUID()}.tmp`);
	try {
		const file = await fs.open(temporary, "wx");
		try {
			await file.writeFile(contents, "utf8");
			await file.sync();
		} finally {
			await file.close();
		}
		for (let suffix = 0; ; suffix++) {
			const name = suffix ? `${baseName} ${suffix}` : baseName;
			// A legacy `.framelo` project with this name would show twice in the library.
			if (await hasProjectNamed(directory, name)) continue;
			const target = path.join(directory, `${name}.${PROJECT_FILE_EXTENSION}`);
			try {
				await fs.link(temporary, target);
				return target;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			}
		}
	} finally {
		await fs.rm(temporary, { force: true });
	}
}
