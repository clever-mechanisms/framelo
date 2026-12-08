import { useEffect, useMemo } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { getLocalMediaServerPath } from "@/lib/localMediaUrl";
import { fromFileUrl } from "@/lib/project/projectPersistence";
import type { SourceAudioTrackMeta } from "@/lib/scene/model/audioTypes";
import {
	buildSourceSidecarPathCandidates,
	buildTimelineSourceAudioTracks,
	resolveHasSourceAudio,
	resolveSourceAudioPeaksResource,
} from "../sourceAudioTracks";
import { useSourceAudioPresence } from "./useSourceAudioPresence";
import { useTimelineAudioPeaks } from "./useTimelineAudioPeaks";

interface TimelineSourceAudioParams {
	videoPath?: string | null;
	videoSourcePath?: string | null;
	cursorTelemetrySourcePath?: string | null;
	showSourceAudioTrack: boolean;
	sourceAudioResourceVersion: number;
	onSourceAudioAvailabilityChange?: (available: boolean) => void;
	onSourceAudioTracksMetaChange?: (tracks: SourceAudioTrackMeta) => void;
}

/** The recording's mic and system sidecars: candidate paths, and the first one's peaks. */
function useSidecarPeaks(
	localSourcePath: string | null,
	kind: "mic" | "system",
	resourceVersion: number,
) {
	const paths = useMemo(
		() => (localSourcePath ? buildSourceSidecarPathCandidates(localSourcePath, kind) : []),
		[localSourcePath, kind],
	);
	const fallbackResources = useMemo(() => paths.slice(1), [paths]);
	return useTimelineAudioPeaks(paths[0] ?? null, { fallbackResources, resourceVersion });
}

/**
 * The recording's audio tracks the timeline can show under the clips (mic and system
 * sidecars, or the source video's own audio), whether they are still loading, and the
 * track list reported back to the editor.
 */
export function useTimelineSourceAudioTracks({
	videoPath,
	videoSourcePath,
	cursorTelemetrySourcePath,
	showSourceAudioTrack,
	sourceAudioResourceVersion,
	onSourceAudioAvailabilityChange,
	onSourceAudioTracksMetaChange,
}: TimelineSourceAudioParams) {
	const t = useScopedT("settings");
	const localSourcePath = useMemo(() => {
		if (!videoPath) return null;
		return (
			getLocalMediaServerPath(videoPath) ||
			(/^file:\/\//i.test(videoPath) ? fromFileUrl(videoPath) : videoPath)
		);
	}, [videoPath]);
	const { peaks: micSidecarPeaks, settled: micSidecarSettled } = useSidecarPeaks(
		localSourcePath,
		"mic",
		sourceAudioResourceVersion,
	);
	const { peaks: systemSidecarPeaks, settled: systemSidecarSettled } = useSidecarPeaks(
		localSourcePath,
		"system",
		sourceAudioResourceVersion,
	);
	const sidecarPeaksSettled = micSidecarSettled && systemSidecarSettled;
	// The source video's audio is only used when no system sidecar replaces it.
	const needsSourceAudio = sidecarPeaksSettled && systemSidecarPeaks === null;
	const { presence: sourceAudioPresence, settled: sourceAudioPresenceSettled } =
		useSourceAudioPresence(
			needsSourceAudio ? localSourcePath : null,
			sourceAudioResourceVersion,
		);
	const sourceAudioPeaksResource = resolveSourceAudioPeaksResource({
		videoPath,
		sidecarPeaksSettled,
		hasSystemSidecarPeaks: systemSidecarPeaks !== null,
		sourceAudioPresence,
		sourceAudioVisible: showSourceAudioTrack,
	});
	const { peaks: sourceAudioPeaks, settled: sourceAudioSettled } = useTimelineAudioPeaks(
		sourceAudioPeaksResource,
		{ resourceVersion: sourceAudioResourceVersion },
	);
	const hasSourceAudio = resolveHasSourceAudio(sourceAudioPresence, sourceAudioPeaks);
	const sourceAudioTracks = useMemo(
		() =>
			buildTimelineSourceAudioTracks({
				hasSourceAudio,
				sourceAudioPeaks,
				micSidecarPeaks,
				systemSidecarPeaks,
				labels: {
					// The same names the Audio tab uses for these tracks.
					system: t("audio.systemAudio", "System audio"),
					mic: t("audio.microphone", "Microphone"),
					mixed: t("audio.recordingTrack", "Recording"),
				},
			}),
		[hasSourceAudio, micSidecarPeaks, sourceAudioPeaks, systemSidecarPeaks, t],
	);

	const isLoading = useMemo(() => {
		// If we are still actively trying to load audio peaks (sidecars, then the source)
		if (
			videoPath &&
			(!sidecarPeaksSettled || !sourceAudioPresenceSettled || !sourceAudioSettled)
		) {
			return true;
		}

		// Robust telemetry loading detection:
		// If a source path is set but telemetry hasn't arrived (or failed/retried) for it yet.
		if (videoSourcePath && cursorTelemetrySourcePath !== videoSourcePath) return true;

		return false;
	}, [
		videoPath,
		videoSourcePath,
		cursorTelemetrySourcePath,
		sidecarPeaksSettled,
		sourceAudioPresenceSettled,
		sourceAudioSettled,
	]);
	useEffect(() => {
		onSourceAudioTracksMetaChange?.(
			sourceAudioTracks.map((track) => ({ id: track.id, label: track.label })),
		);
	}, [onSourceAudioTracksMetaChange, sourceAudioTracks]);
	useEffect(() => {
		onSourceAudioAvailabilityChange?.(sourceAudioTracks.length > 0);
	}, [onSourceAudioAvailabilityChange, sourceAudioTracks.length]);

	return { sourceAudioTracks, isLoading };
}
