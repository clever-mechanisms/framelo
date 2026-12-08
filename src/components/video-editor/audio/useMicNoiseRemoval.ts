import { useEffect, useMemo, useRef, useState } from "react";
import { type MicNoiseRemovalLevel, shouldCleanMic } from "@/lib/voiceCleanup";
import {
	applyCleanMicPath,
	findMicTrack,
	getMicNoiseRemovalJobKey,
	getMicNoiseRemovalStateFromResponse,
	type MicNoiseRemovalState,
	resolveMicNoiseRemovalState,
} from "./micNoiseRemoval";

type FallbackStatus = "loading" | "ready" | "error";

type Job = { state: MicNoiseRemovalState; cleanPath: string | null };

interface UseMicNoiseRemovalParams {
	level: MicNoiseRemovalLevel;
	videoResource: string | null;
	sourceAudioFallbackPaths: string[];
	sourceAudioFallbackStartDelayMsByPath: Record<string, number>;
	sourceAudioFallbackStatus: FallbackStatus;
	/** The video's own audio track is the microphone alone (see findMicTrack). */
	embeddedMicrophone?: boolean;
	/** Project-wide mic volume (0-1). */
	micVolume: number;
	/** Project-wide volume of the recording's own track (0-1), the mic when `embeddedMicrophone`. */
	recordingVolume?: number;
	/** Bumped when late recording sidecars are finalized; a finished sidecar is cleaned again. */
	resourceVersion?: number;
}

/**
 * "Clean up voice": asks the main process for a cleaned copy of the mic sidecar, or of the video's
 * own track when that is the mic alone (cached on disk, the original is never changed), and swaps
 * it into the companion audio list that the preview and both exporters read. While the copy is being made the raw mic keeps playing and the audio status
 * reads "loading", which holds exports back exactly like late recording sidecars do.
 */
export function useMicNoiseRemoval({
	level,
	videoResource,
	sourceAudioFallbackPaths,
	sourceAudioFallbackStartDelayMsByPath,
	sourceAudioFallbackStatus,
	embeddedMicrophone = false,
	micVolume: sidecarVolume,
	recordingVolume = 1,
	resourceVersion = 0,
}: UseMicNoiseRemovalParams) {
	const micTrack = useMemo(
		() => findMicTrack(videoResource, sourceAudioFallbackPaths, embeddedMicrophone),
		[videoResource, sourceAudioFallbackPaths, embeddedMicrophone],
	);
	const micPath = micTrack?.path ?? null;
	const micEmbedded = micTrack?.embedded === true;
	const micVolume = micTrack?.trackId === "mixed" ? recordingVolume : sidecarVolume;
	const wanted =
		level !== "off" &&
		micPath !== null &&
		sourceAudioFallbackStatus === "ready" &&
		shouldCleanMic(level, micVolume);
	const jobKey =
		wanted && micPath ? getMicNoiseRemovalJobKey(micPath, level, resourceVersion) : null;
	const [jobs, setJobs] = useState<Record<string, Job>>({});
	const job = jobKey ? jobs[jobKey] : undefined;
	// Read by the effect to skip finished jobs; a dependency would restart running ones.
	const jobsRef = useRef(jobs);
	jobsRef.current = jobs;

	useEffect(() => {
		if (!jobKey || !micPath || level === "off") return;
		// Finished jobs are reused; interrupted (still "processing") and failed ones run again.
		const previous = jobsRef.current[jobKey]?.state.status;
		if (previous && previous !== "processing" && previous !== "error") return;
		const api = window.electronAPI;
		if (!api?.cleanMicTrack) {
			setJobs((current) => ({
				...current,
				[jobKey]: { state: { status: "unsupported" }, cleanPath: null },
			}));
			return;
		}
		let cancelled = false;
		setJobs((current) => ({
			...current,
			[jobKey]: { state: { status: "processing", progress: 0 }, cleanPath: null },
		}));
		const stopProgress = api.onVoiceCleanupProgress?.((payload) => {
			if (cancelled || payload.sourcePath !== micPath || payload.level !== level) return;
			setJobs((current) =>
				current[jobKey]?.state.status === "processing"
					? {
							...current,
							[jobKey]: {
								state: { status: "processing", progress: payload.progress },
								cleanPath: null,
							},
						}
					: current,
			);
		});
		void api
			.cleanMicTrack({ sourcePath: micPath, level })
			.catch((error: unknown) => ({ status: "error" as const, error: String(error) }))
			.then((response) => {
				if (cancelled) return;
				const state = getMicNoiseRemovalStateFromResponse(response);
				setJobs((current) => {
					const next = { ...current };
					if (state) {
						next[jobKey] = {
							state,
							cleanPath: response.status === "ready" ? response.path : null,
						};
					} else {
						delete next[jobKey];
					}
					return next;
				});
			});
		return () => {
			cancelled = true;
			stopProgress?.();
		};
	}, [jobKey, micPath, level]);

	return useMemo(() => {
		const passthrough = {
			sourceAudioFallbackPaths,
			sourceAudioFallbackStartDelayMsByPath,
			sourceAudioFallbackStatus,
		};
		const state = resolveMicNoiseRemovalState({
			level,
			micPath,
			sourceAudioFallbackStatus,
			micAudible: shouldCleanMic(level, micVolume),
			jobState: job?.state,
		});

		if (!wanted || !micPath) return { ...passthrough, micNoiseRemovalState: state };
		if (state.status === "processing") {
			return {
				...passthrough,
				sourceAudioFallbackStatus: "loading" as FallbackStatus,
				micNoiseRemovalState: state,
			};
		}
		if (state.status === "ready" && job?.cleanPath) {
			const swapped = applyCleanMicPath(
				sourceAudioFallbackPaths,
				sourceAudioFallbackStartDelayMsByPath,
				micPath,
				job.cleanPath,
				micEmbedded,
			);
			return {
				sourceAudioFallbackPaths: swapped.paths,
				sourceAudioFallbackStartDelayMsByPath: swapped.startDelayMsByPath,
				sourceAudioFallbackStatus,
				micNoiseRemovalState: state,
			};
		}
		return { ...passthrough, micNoiseRemovalState: state };
	}, [
		job,
		level,
		micEmbedded,
		micPath,
		micVolume,
		sourceAudioFallbackPaths,
		sourceAudioFallbackStartDelayMsByPath,
		sourceAudioFallbackStatus,
		wanted,
	]);
}
