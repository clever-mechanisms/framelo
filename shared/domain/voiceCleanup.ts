/** "Clean up voice" setting of a project. Off for every project that predates it. */
export type MicNoiseRemovalLevel = "off" | "light" | "balanced" | "strong";

export type VoiceCleanupResult =
	/** The cleaned copy of the mic track. */
	| { status: "ready"; path: string }
	/** Nothing to clean: no pause quieter than the voice to learn the noise from. */
	| { status: "skipped"; reason: "no-noise-floor" }
	/** This FFmpeg cannot run the cleanup; the raw mic plays and exports unchanged. */
	| { status: "unsupported"; reason: string };

/** Answer of the `clean-mic-track` IPC call. */
export type CleanMicTrackResponse =
	| VoiceCleanupResult
	| { status: "off" }
	/** Replaced by a request for another level of the same file. */
	| { status: "cancelled" }
	| { status: "error"; error: string };
