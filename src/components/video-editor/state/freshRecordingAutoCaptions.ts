export type WhisperModelStatusResult =
	| {
			success: boolean;
			exists?: boolean;
			path?: string | null;
			models?: ReadonlyArray<{
				id: string;
				exists: boolean;
				path: string;
			}>;
			legacySmallModel?: {
				exists: boolean;
				path: string;
			} | null;
	  }
	| null
	| undefined;

export type LocalWhisperReadiness = "ready" | "pending" | "unavailable";

function collectManagedModelPaths(status: NonNullable<WhisperModelStatusResult>): {
	managedPaths: Set<string>;
	existingManagedPaths: Set<string>;
} {
	const managedPaths = new Set<string>();
	const existingManagedPaths = new Set<string>();

	const record = (filePath: string | null | undefined, exists: boolean) => {
		const trimmed = filePath?.trim();
		if (!trimmed) return;
		managedPaths.add(trimmed);
		if (exists) existingManagedPaths.add(trimmed);
	};

	record(status.path, Boolean(status.exists));
	for (const entry of status.models ?? []) {
		record(entry.path, entry.exists);
	}
	if (status.legacySmallModel) {
		record(status.legacySmallModel.path, status.legacySmallModel.exists);
	}

	return { managedPaths, existingManagedPaths };
}

/**
 * Determines whether a local Whisper model is already installed and ready for automatic caption
 * generation without triggering any downloads.
 */
export function resolveLocalWhisperModelReadiness({
	whisperModelPath,
	whisperModelDownloadStatus,
	smallModelStatus,
}: {
	whisperModelPath: string | null;
	whisperModelDownloadStatus: "idle" | "downloading" | "downloaded" | "error";
	smallModelStatus: WhisperModelStatusResult;
}): LocalWhisperReadiness {
	const configuredPath = whisperModelPath?.trim() || null;

	if (smallModelStatus?.success) {
		const { managedPaths, existingManagedPaths } = collectManagedModelPaths(smallModelStatus);
		if (configuredPath) {
			if (!managedPaths.has(configuredPath) || existingManagedPaths.has(configuredPath)) {
				return "ready";
			}
			// The saved path points to a deleted managed tier: wait for rehydration if another tier exists.
			return existingManagedPaths.size > 0 ? "pending" : "unavailable";
		}
		// Wait until the caption controller finishes hydrating an installed managed model into state.
		return existingManagedPaths.size > 0 ? "pending" : "unavailable";
	}

	if (configuredPath && whisperModelDownloadStatus === "downloaded") {
		return "ready";
	}
	return "unavailable";
}

/**
 * Auto captions for a fresh recording (the `autoGenerateCaptions` preference): tracks which
 * fresh recording waits for automatic caption generation and guarantees at-most-once firing
 * per opened recording while never firing on reopened projects.
 */
export class FreshRecordingAutoCaptions {
	/** The video URL of the fresh recording waiting for auto captions. */
	private awaitingPath: string | null = null;
	/** The video URL whose auto captions were already triggered or skipped. */
	private handledPath: string | null = null;

	/** Makes `path` the fresh recording waiting for auto captions; null means none waits. */
	awaitRecording(path: string | null): void {
		this.awaitingPath = path;
	}

	/** True while `path` waits for auto captions that have not been handled yet. */
	isAwaiting(path: string | null): boolean {
		return Boolean(path) && this.awaitingPath === path && this.handledPath !== path;
	}

	/** Marks `path` as handled so automatic caption generation never triggers twice. */
	markHandled(path: string | null): void {
		if (!path) return;
		if (this.awaitingPath === path) {
			this.awaitingPath = null;
		}
		this.handledPath = path;
	}

	/** Forgets the previous source's state so a new recording starts fresh. */
	resetSource(): void {
		this.awaitingPath = null;
		this.handledPath = null;
	}
}
