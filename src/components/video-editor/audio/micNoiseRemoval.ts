import { buildResolvedAudioPlan } from "@/lib/exporter/audioRoutingEngine";
import { getLocalFilePathFromResource } from "@/lib/exporter/mediaResource";
import type { CleanMicTrackResponse, MicNoiseRemovalLevel } from "@/lib/voiceCleanup";

/** What the Audio tab shows next to "Clean up voice". */
export type MicNoiseRemovalState =
	| { status: "off" }
	/** The recording has no separate mic track (cleaning a mixed track would also hit system audio). */
	| { status: "no-mic" }
	/** The mic volume is at or below Cap's -30 dB gate; the raw mic is used. */
	| { status: "muted" }
	| { status: "processing"; progress: number }
	| { status: "ready" }
	| { status: "skipped" }
	| { status: "unsupported" }
	| { status: "error"; error: string };

/**
 * The track "Clean up voice" works on: the recording's dedicated mic sidecar, exactly as the
 * exporters route it, or else the video's own audio track when main reports it holds only the
 * microphone (a native recording without system audio) and nothing replaces it. Null otherwise.
 * `trackId` is the Audio tab track whose volume applies to it.
 */
export function findMicTrack(
	videoResource: string | null | undefined,
	sourceAudioFallbackPaths: string[],
	embeddedMicrophone = false,
): { path: string; trackId: "mic" | "mixed"; embedded: boolean } | null {
	const plan = buildResolvedAudioPlan({ videoResource, sourceAudioFallbackPaths });
	if (plan.pathsByTrack.mic)
		return { path: plan.pathsByTrack.mic, trackId: "mic", embedded: false };
	if (!embeddedMicrophone || plan.playbackPaths.length > 0 || !videoResource) return null;
	const videoPath = getLocalFilePathFromResource(videoResource);
	return videoPath ? { path: videoPath, trackId: "mixed", embedded: true } : null;
}

/**
 * Swaps the mic sidecar for its cleaned copy in the companion audio list, keeping its position
 * and its start delay, so preview and both exporters route, delay, trim and speed it exactly as
 * they did the original.
 *
 * When the mic is the video's own track (`embedded`, so nothing else is listed), the list becomes
 * the copy followed by the video. The copy's name routes it as the recording's track ("mixed",
 * see `getVoiceCleanupTrackSuffix`), which every exporter and the preview play instead of the
 * video's audio, never next to it. It comes first so it stays that track even where the video
 * is spelled differently (the exporters' media URL against the editor's source path); the
 * listed video sends single-source exports through the routed offline mix. It starts at the
 * video's time zero, so it needs no delay.
 */
export function applyCleanMicPath(
	paths: string[],
	startDelayMsByPath: Record<string, number>,
	micPath: string,
	cleanPath: string,
	embedded = false,
): { paths: string[]; startDelayMsByPath: Record<string, number> } {
	if (embedded && micPath !== cleanPath) {
		return { paths: [cleanPath, micPath], startDelayMsByPath };
	}
	if (micPath === cleanPath || !paths.includes(micPath)) {
		return { paths, startDelayMsByPath };
	}
	const nextDelays = { ...startDelayMsByPath };
	if (micPath in nextDelays) {
		nextDelays[cleanPath] = nextDelays[micPath];
		delete nextDelays[micPath];
	}
	return {
		paths: paths.map((path) => (path === micPath ? cleanPath : path)),
		startDelayMsByPath: nextDelays,
	};
}

/** Maps an IPC answer to the Audio tab state; null when it should be ignored (superseded). */
export function getMicNoiseRemovalStateFromResponse(
	response: CleanMicTrackResponse,
): MicNoiseRemovalState | null {
	switch (response.status) {
		case "ready":
			return { status: "ready" };
		case "skipped":
			return { status: "skipped" };
		case "unsupported":
			return { status: "unsupported" };
		case "error":
			return { status: "error", error: response.error };
		case "off":
			return { status: "off" };
		case "cancelled":
			return null;
	}
}

/**
 * What the Audio tab shows. A recording without a separate mic track says so whatever the level,
 * so the explanation appears before anyone picks a level (and nobody is stuck on a level whose
 * buttons disappeared). While the recorded tracks are still being looked up nothing is claimed.
 */
export function resolveMicNoiseRemovalState(input: {
	level: MicNoiseRemovalLevel;
	micPath: string | null;
	sourceAudioFallbackStatus: "loading" | "ready" | "error";
	micAudible: boolean;
	jobState: MicNoiseRemovalState | undefined;
}): MicNoiseRemovalState {
	if (!input.micPath && input.sourceAudioFallbackStatus !== "loading") {
		return { status: "no-mic" };
	}
	if (input.level === "off") return { status: "off" };
	if (input.sourceAudioFallbackStatus === "error") {
		return { status: "error", error: "The recorded audio could not be loaded" };
	}
	if (!input.micPath) return { status: "processing", progress: 0 };
	if (!input.micAudible) return { status: "muted" };
	return input.jobState ?? { status: "processing", progress: 0 };
}

export function getMicNoiseRemovalJobKey(
	micPath: string,
	level: MicNoiseRemovalLevel,
	resourceVersion = 0,
) {
	return `${level}\u0000${resourceVersion}\u0000${micPath}`;
}
