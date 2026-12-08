import type { AudioPeaksData, SourceAudioTrackWithPeaks } from "@/lib/scene/model/audioTypes";

const SOURCE_SIDECAR_EXTENSIONS = [".wav", ".m4a", ".webm"] as const;

export function buildSourceSidecarPathCandidates(
	source: string,
	suffix: "mic" | "system",
): string[] {
	const lastSlash = source.lastIndexOf("/");
	const dir = lastSlash >= 0 ? source.slice(0, lastSlash + 1) : "";
	const fileName = lastSlash >= 0 ? source.slice(lastSlash + 1) : source;
	const dotIndex = fileName.lastIndexOf(".");
	const baseName = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
	return SOURCE_SIDECAR_EXTENSIONS.map((extension) => `${dir}${baseName}.${suffix}${extension}`);
}

/**
 * Whether the source video has an audio stream: "pending" while probing, "unknown"
 * when no probe is available (the peaks then decide, as before).
 */
export type SourceAudioPresence = "pending" | "present" | "absent" | "unknown";

/**
 * Source-video peaks are only shown when no system sidecar exists (as the mixed
 * track, or as the system track beside a mic sidecar). Decoding the full source
 * video is the most expensive waveform, so wait for the sidecars to settle, skip it
 * when the system sidecar replaces it, and, once a probe has found an audio stream,
 * wait until the source audio rows are visible.
 */
export function resolveSourceAudioPeaksResource({
	videoPath,
	sidecarPeaksSettled,
	hasSystemSidecarPeaks,
	sourceAudioPresence,
	sourceAudioVisible,
}: {
	videoPath: string | null | undefined;
	sidecarPeaksSettled: boolean;
	hasSystemSidecarPeaks: boolean;
	sourceAudioPresence: SourceAudioPresence;
	sourceAudioVisible: boolean;
}): string | null {
	if (!videoPath || !sidecarPeaksSettled || hasSystemSidecarPeaks) return null;
	switch (sourceAudioPresence) {
		case "pending":
		case "absent":
			return null;
		case "present":
			return sourceAudioVisible ? videoPath : null;
		case "unknown":
			// Without a probe only the peaks can tell whether the track exists.
			return videoPath;
	}
}

/** Track existence comes from the probe; peaks only stand in when it is unavailable. */
export function resolveHasSourceAudio(
	sourceAudioPresence: SourceAudioPresence,
	sourceAudioPeaks: AudioPeaksData | null,
): boolean {
	if (sourceAudioPresence === "present") return true;
	if (sourceAudioPresence === "unknown") return sourceAudioPeaks !== null;
	return false;
}

/**
 * The track list depends on which sources exist, never on whether the source
 * video's peaks have loaded: a source track carries `peaks: null` while hidden or
 * still decoding.
 */
export function buildTimelineSourceAudioTracks({
	hasSourceAudio,
	sourceAudioPeaks,
	micSidecarPeaks,
	systemSidecarPeaks,
	labels,
}: {
	hasSourceAudio: boolean;
	sourceAudioPeaks: AudioPeaksData | null;
	micSidecarPeaks: AudioPeaksData | null;
	systemSidecarPeaks: AudioPeaksData | null;
	labels: {
		system: string;
		mic: string;
		mixed: string;
	};
}): SourceAudioTrackWithPeaks[] {
	if (systemSidecarPeaks || micSidecarPeaks) {
		const tracks: SourceAudioTrackWithPeaks[] = [];
		if (systemSidecarPeaks) {
			tracks.push({
				id: "system",
				label: labels.system,
				peaks: systemSidecarPeaks,
			});
		} else if (micSidecarPeaks && hasSourceAudio) {
			tracks.push({
				id: "system",
				label: labels.system,
				peaks: sourceAudioPeaks,
			});
		}
		if (micSidecarPeaks) {
			tracks.push({
				id: "mic",
				label: labels.mic,
				peaks: micSidecarPeaks,
			});
		}
		return tracks;
	}

	return hasSourceAudio
		? [
				{
					id: "mixed",
					label: labels.mixed,
					peaks: sourceAudioPeaks,
				},
			]
		: [];
}
