/** Extension (without the dot) that new projects are saved with. */
export const PROJECT_FILE_EXTENSION = "frame";
/** Projects saved before `.frame`; they still open and keep saving to their own file. */
const LEGACY_PROJECT_FILE_EXTENSION = "framelo";
/** Every extension Framelo opens as a project, the current one first. */
export const PROJECT_FILE_EXTENSIONS: readonly string[] = [
	PROJECT_FILE_EXTENSION,
	LEGACY_PROJECT_FILE_EXTENSION,
];

/**
 * The project extension of a path or file name, lowercased and without the dot, or null when it is
 * not a project file. Like `path.extname`, a leading dot alone (`.frame`) is not an extension.
 */
export function getProjectFileExtension(filePath: string): string | null {
	const fileName = filePath.slice(filePath.lastIndexOf("/") + 1);
	const dot = fileName.lastIndexOf(".");
	if (dot <= 0) return null;
	const extension = fileName.slice(dot + 1).toLowerCase();
	return PROJECT_FILE_EXTENSIONS.includes(extension) ? extension : null;
}

export function hasProjectFileExtension(filePath: string): boolean {
	return getProjectFileExtension(filePath) !== null;
}

/** The file name without its project extension; other names are returned unchanged. */
export function stripProjectFileExtension(fileName: string): string {
	const extension = getProjectFileExtension(fileName);
	return extension ? fileName.slice(0, -(extension.length + 1)) : fileName;
}
