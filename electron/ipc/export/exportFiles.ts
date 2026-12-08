import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { app } from "electron";

/** A short random token that keeps concurrent exports' temp files apart. */
export const createTempFileToken = () => randomUUID().slice(0, 8);

export async function removeTemporaryExportFile(filePath: string | null | undefined) {
	if (!filePath) {
		return;
	}

	try {
		await fs.rm(filePath, { force: true });
	} catch {
		// Ignore cleanup failures for temp export artifacts.
	}
}

/** Whether a path lies strictly inside the OS temp directory. */
export function isTempPathSafe(tempPath: string): boolean {
	const tempRoot = path.resolve(app.getPath("temp"));
	const candidate = path.resolve(tempPath);
	if (candidate === tempRoot) {
		return false;
	}
	const withSep = tempRoot.endsWith(path.sep) ? tempRoot : tempRoot + path.sep;
	return candidate.startsWith(withSep);
}

const MAX_IN_MEMORY_EXPORT_BYTES = 0x7fffffff;

export function getInMemoryExportTooLargeMessage(byteLength: number) {
	if (byteLength <= MAX_IN_MEMORY_EXPORT_BYTES) {
		return null;
	}

	return "Export is too large for the legacy in-memory save path. Please retry with temp-file streaming enabled.";
}

function getPartialExportDestinationPath(destinationPath: string) {
	const parsed = path.parse(destinationPath);
	const suffix = `${Date.now()}-${createTempFileToken()}`;
	return path.join(parsed.dir, `.framelo-partial-${parsed.name}-${suffix}${parsed.ext}`);
}

/** Rename errors after which a move falls back to copy + unlink. */
const RENAME_FALLBACK_ERROR_CODES = new Set(["EXDEV", "EPERM", "ENOTEMPTY", "EEXIST"]);

/**
 * Renames a copied export into place. When the rename is refused because the destination
 * exists, the existing file is set aside first and only removed once the new one is in place.
 */
async function publishPartialExport(partialDestinationPath: string, destinationPath: string) {
	try {
		await fs.rename(partialDestinationPath, destinationPath);
		return;
	} catch (renameError) {
		const code = (renameError as NodeJS.ErrnoException).code;
		if (code !== "EEXIST" && code !== "EPERM") {
			throw renameError;
		}
	}

	const backupDestinationPath = getPartialExportDestinationPath(destinationPath);
	let movedExistingDestination = false;
	try {
		await fs.rename(destinationPath, backupDestinationPath);
		movedExistingDestination = true;
	} catch (backupError) {
		if ((backupError as NodeJS.ErrnoException).code !== "ENOENT") {
			throw backupError;
		}
	}

	try {
		await fs.rename(partialDestinationPath, destinationPath);
	} catch (replaceError) {
		if (movedExistingDestination) {
			await fs.rename(backupDestinationPath, destinationPath).catch(() => undefined);
		}
		throw replaceError;
	}

	if (movedExistingDestination) {
		await fs.rm(backupDestinationPath, { force: true }).catch((cleanupError) => {
			console.warn(
				`[export] Failed to remove backup file after replace (${backupDestinationPath}):`,
				cleanupError,
			);
		});
	}
}

export async function moveExportedTempFile(tempPath: string, destinationPath: string) {
	await fs.mkdir(path.dirname(destinationPath), { recursive: true });
	try {
		await fs.rename(tempPath, destinationPath);
		return;
	} catch (error) {
		if (!RENAME_FALLBACK_ERROR_CODES.has((error as NodeJS.ErrnoException).code ?? "")) {
			throw error;
		}
		// Cross-device moves and other refused renames fall back to copy + unlink so
		// exporting to a different volume still works.
	}

	const partialDestinationPath = getPartialExportDestinationPath(destinationPath);
	try {
		await fs.copyFile(tempPath, partialDestinationPath);
		await publishPartialExport(partialDestinationPath, destinationPath);
		try {
			await fs.rm(tempPath, { force: true });
		} catch (unlinkError) {
			// Copy succeeded, so the export itself is safe; surface the leaked temp
			// path instead of silently swallowing the failure so operators can
			// reclaim disk space manually if the OS temp reaper misses it.
			console.warn(
				`[export] Failed to remove temp file after cross-volume copy (${tempPath}):`,
				unlinkError,
			);
		}
	} catch (error) {
		await fs.rm(partialDestinationPath, { force: true }).catch(() => undefined);
		throw error;
	}
}
