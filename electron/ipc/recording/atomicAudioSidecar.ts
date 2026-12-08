import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";

type SidecarMetadataPaths = {
	metadataPath: string;
	stagedMetadataPath: string;
	previousMetadataPath: string;
};

/** How to undo published timing metadata if the audio itself then fails to publish. */
interface SidecarMetadataRollback {
	/** Keep the previous metadata's backup when the rollback fails, so it stays recoverable. */
	keepsBackup: boolean;
	run(paths: SidecarMetadataPaths): Promise<void>;
	describeFailure(paths: SidecarMetadataPaths): string;
}

/** A previous metadata file was backed up: put it back. */
const RESTORE_PREVIOUS_METADATA: SidecarMetadataRollback = {
	keepsBackup: true,
	run: (paths) => fs.rename(paths.previousMetadataPath, paths.metadataPath),
	describeFailure: (paths) =>
		`Audio publication and metadata rollback failed; previous metadata backup: ${paths.previousMetadataPath}`,
};

/** There was no previous metadata: remove the new one. */
const REMOVE_NEW_METADATA: SidecarMetadataRollback = {
	keepsBackup: false,
	run: (paths) => fs.rm(paths.metadataPath, { force: true }),
	describeFailure: () =>
		"Audio publication failed and its new timing metadata could not be removed",
};

/**
 * Backs up the current timing metadata (if any) and publishes the new one.
 * Returns how to roll the publication back.
 */
async function publishSidecarMetadata(
	paths: SidecarMetadataPaths,
	metadata: Record<string, unknown>,
): Promise<SidecarMetadataRollback> {
	await fs.writeFile(paths.stagedMetadataPath, JSON.stringify(metadata));
	let rollback = REMOVE_NEW_METADATA;
	try {
		await fs.copyFile(paths.metadataPath, paths.previousMetadataPath, constants.COPYFILE_EXCL);
		rollback = RESTORE_PREVIOUS_METADATA;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	await fs.rename(paths.stagedMetadataPath, paths.metadataPath);
	return rollback;
}

/** Publish completed audio with its timing in place; callers then refresh readers. */
export async function writeAtomicAudioSidecar(
	finalPath: string,
	encode: (stagingPath: string) => Promise<unknown>,
	metadata?: Record<string, unknown>,
) {
	const stagingPath = `${finalPath}.pending-${randomUUID()}.wav`;
	const paths: SidecarMetadataPaths = {
		metadataPath: `${finalPath}.json`,
		stagedMetadataPath: `${stagingPath}.json`,
		previousMetadataPath: `${stagingPath}.previous.json`,
	};
	const { stagedMetadataPath, previousMetadataPath } = paths;
	let rollback: SidecarMetadataRollback | null = null;
	let preserveMetadataBackup = false;
	try {
		await encode(stagingPath);
		if (metadata !== undefined) {
			rollback = await publishSidecarMetadata(paths, metadata);
		}
		// Both paths share a directory: rename publishes the completed WAV atomically.
		await fs.rename(stagingPath, finalPath);
	} catch (error) {
		if (rollback) {
			try {
				await rollback.run(paths);
			} catch (rollbackError) {
				// Keep the old timing recoverable if the filesystem also rejects rollback.
				preserveMetadataBackup = rollback.keepsBackup;
				throw Object.assign(new Error(rollback.describeFailure(paths)), {
					cause: error,
					rollbackError,
				});
			}
		}
		throw error;
	} finally {
		await Promise.all(
			[
				stagingPath,
				stagedMetadataPath,
				...(preserveMetadataBackup ? [] : [previousMetadataPath]),
			].map((filePath) => fs.rm(filePath, { force: true }).catch(() => undefined)),
		);
	}
}
