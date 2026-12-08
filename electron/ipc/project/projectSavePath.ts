import fs from "node:fs/promises";
import path from "node:path";
import {
	getProjectFileExtension,
	PROJECT_FILE_EXTENSION,
	PROJECT_FILE_EXTENSIONS,
} from "../../../src/lib/projectFileExtension";

export async function resolveComparablePath(filePath: string) {
	return fs.realpath(filePath).catch(() => path.resolve(filePath));
}

/**
 * The file a named save writes. The active project keeps its own file when the name is unchanged,
 * and a rename keeps its folder and extension, as a rename from the library does, so a project
 * opened from another folder is never moved into `projectsDir` and a legacy `.framelo` project is
 * never silently moved to `.frame`. Copies and new projects go to `projectsDir`. Another project
 * file that already has the name (in any project extension) is returned so the overwrite check
 * can refuse it instead of saving a second project under the same name. Anything else becomes a
 * new `.frame` file.
 */
export async function resolveNamedProjectSavePath(
	projectsDir: string,
	name: string,
	activeProjectPath: string | null,
	mode: "rename" | "copy",
) {
	const activeExtension = activeProjectPath ? getProjectFileExtension(activeProjectPath) : null;
	const renamesActive =
		mode === "rename" && activeProjectPath !== null && activeExtension !== null;
	const directory = renamesActive ? path.dirname(path.resolve(activeProjectPath)) : projectsDir;
	const preferred = (renamesActive && activeExtension) || PROJECT_FILE_EXTENSION;
	const candidates = [
		preferred,
		...PROJECT_FILE_EXTENSIONS.filter((extension) => extension !== preferred),
	].map((extension) => path.join(directory, `${name}.${extension}`));

	if (activeProjectPath && activeExtension) {
		const active = await resolveComparablePath(activeProjectPath);
		for (const candidate of candidates) {
			if ((await resolveComparablePath(candidate)) === active) return activeProjectPath;
		}
	}
	for (const candidate of candidates) {
		const exists = await fs.stat(candidate).then(
			(stats) => stats.isFile(),
			() => false,
		);
		if (exists) return candidate;
	}
	return candidates[0];
}
