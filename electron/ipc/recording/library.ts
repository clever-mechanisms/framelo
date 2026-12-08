import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { shell } from "electron";
import type { RecordingLibraryEntry } from "../../../src/types/recordingLibrary";
import { getRecordingsDir } from "../../ipcCore/utils";
import { buildMediaUrl } from "../../mediaProtocol";
import { rememberApprovedLocalReadPath } from "../project/manager";
import { belongsToRecording } from "./recordingFiles";

let mutation = Promise.resolve();
const undoBatches = new Map<string, { bundle: string; files: string[] }>();
const isRecording = (name: string) =>
	/\.(mp4|mov|webm|mkv|m4v)$/i.test(name) && !/[.-]webcam[.-]/i.test(name);
/** Plain UTF-16 code unit order, so a batch's key never depends on locale or input order. */
function compareCodeUnits(left: string, right: string) {
	if (left < right) return -1;
	if (left > right) return 1;
	return 0;
}
const batchKey = (paths: string[]) => JSON.stringify([...new Set(paths)].sort(compareCodeUnits));

export function listRecordings(includeSources = false): Promise<RecordingLibraryEntry[]> {
	const task = mutation.then(async () => {
		const root = await fs.realpath(await getRecordingsDir());
		const entries = await fs.readdir(root, { withFileTypes: true });
		for (const entry of entries) {
			const staged = path.join(root, entry.name);
			if (
				entry.isDirectory() &&
				/^\.framelo-trash-[A-Za-z0-9]{6}$/.test(entry.name) &&
				![...undoBatches.values()].some((batch) => batch.bundle === staged)
			) {
				await shell.trashItem(staged);
			}
		}
		const result: RecordingLibraryEntry[] = [];
		for (const entry of entries) {
			if (
				!entry.isFile() ||
				!(includeSources
					? /\.(mp4|mov|webm|mkv|m4v|wav|m4a|mp3|ogg|flac)$/i.test(entry.name)
					: isRecording(entry.name))
			)
				continue;
			const filePath = path.join(root, entry.name);
			const stat = await fs.stat(filePath);
			if (!stat.size) continue;
			await rememberApprovedLocalReadPath(filePath);
			result.push({
				path: filePath,
				name: entry.name,
				bytes: stat.size,
				createdAt: stat.mtimeMs,
				url: buildMediaUrl(filePath),
			});
		}
		return result.sort((a, b) => b.createdAt - a.createdAt);
	});
	mutation = task.then(
		() => undefined,
		() => undefined,
	);
	return task;
}

function isValidRecordingSelection(paths: unknown, removed: unknown): paths is string[] {
	return (
		typeof removed === "boolean" &&
		Array.isArray(paths) &&
		paths.length > 0 &&
		paths.every((value) => typeof value === "string")
	);
}

function pathExists(file: string) {
	return fs.lstat(file).then(
		() => true,
		(error) => {
			if (error.code === "ENOENT") return false;
			throw error;
		},
	);
}

/** Errors for which a hard link can't be made, so the staged file is copied instead. */
const LINK_UNSUPPORTED_CODES: ReadonlySet<string> = new Set([
	"EPERM",
	"ENOTSUP",
	"EOPNOTSUPP",
	"EXDEV",
]);

async function restoreStagedFile(staged: string, file: string) {
	try {
		await fs.link(staged, file);
	} catch (error) {
		if (!LINK_UNSUPPORTED_CODES.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
		await fs.copyFile(staged, file, constants.COPYFILE_EXCL);
	}
}

/** Undo: put a staged bundle's files back where they were. */
async function restoreRemovedRecordings(key: string) {
	const batch = undoBatches.get(key);
	if (!batch)
		throw new Error("This removal can no longer be undone. Restore the files from Trash.");
	// Check every destination before restoring any file; never overwrite newer media.
	for (const file of batch.files) {
		if (await pathExists(file))
			throw new Error("A file with this name already exists. Restore it from Trash instead.");
	}
	const restored: string[] = [];
	try {
		for (const file of batch.files) {
			await restoreStagedFile(path.join(batch.bundle, path.basename(file)), file);
			restored.push(file);
		}
	} catch (error) {
		await Promise.all(restored.map((file) => fs.unlink(file)));
		throw error;
	}
	undoBatches.delete(key);
	await fs.rm(batch.bundle, { recursive: true, force: true });
}

/** Move the selected recordings and their companion files into a hidden bundle for Undo. */
async function stageRecordingsForTrash(root: string, selected: string[], key: string) {
	const available = await fs.readdir(root, { withFileTypes: true });
	for (const file of selected) {
		if (!available.some((entry) => entry.name === path.basename(file) && entry.isFile()))
			throw new Error("Recording is missing or is not a regular file");
	}
	const files = available
		.filter(
			(entry) =>
				entry.isFile() &&
				selected.some((file) => belongsToRecording(entry.name, path.basename(file))),
		)
		.map((entry) => path.join(root, entry.name));
	await finishPendingTrash();
	const bundle = await fs.mkdtemp(path.join(root, ".framelo-trash-"));
	const moved: string[] = [];
	try {
		for (const file of files) {
			await fs.rename(file, path.join(bundle, path.basename(file)));
			moved.push(file);
		}
		undoBatches.set(key, { bundle, files });
	} catch (error) {
		for (const file of moved) await fs.rename(path.join(bundle, path.basename(file)), file);
		await fs.rmdir(bundle);
		throw error;
	}
}

/** Stage a bundle by rename for Undo; the next removal or app exit sends it to Trash. */
export function setRecordingsRemoved(paths: string[], removed: boolean): Promise<void> {
	const task = mutation.then(async () => {
		if (!isValidRecordingSelection(paths, removed))
			throw new Error("Invalid recording selection");
		const root = await fs.realpath(await getRecordingsDir());
		const selected = [...new Set(paths)];
		for (const candidate of selected) {
			if (path.dirname(candidate) !== root || !isRecording(path.basename(candidate)))
				throw new Error("Recording is outside the Videos library");
		}
		const key = batchKey(selected);
		if (removed) {
			await stageRecordingsForTrash(root, selected, key);
		} else {
			await restoreRemovedRecordings(key);
		}
	});
	mutation = task.catch(() => undefined);
	return task;
}

async function finishPendingTrash() {
	for (const [key, batch] of undoBatches) {
		await shell.trashItem(batch.bundle);
		undoBatches.delete(key);
	}
}
export function clearRecordingTrashUndo() {
	const task = mutation.then(finishPendingTrash);
	mutation = task.catch(() => undefined);
	return task;
}
