import {
	clampMediaTimeToDuration,
	enablePitchPreservingPlayback,
	estimateCompanionAudioStartDelaySeconds,
	resolvePreviewMediaDuration,
} from "@/lib/mediaTiming";
import { supportsPreviewPlaybackRate } from "../videoPlayback/playbackRate";
import { applyPreviewElementGain } from "./previewAudioGainStage";

/** One sync pass over the recording's companion audio tracks; `cancelled` once superseded. */
export interface SourceAudioSync {
	cancelled: boolean;
	currentTime: number;
	duration: number;
	isPlaying: boolean;
	isCurrentClipMuted: boolean;
	previewVolume: number;
	sourcePlaybackRate: number;
	timelineJumped: boolean;
	driftThreshold: number;
	getSourceTrackPreviewGain: (audioPath: string) => number;
	startDelayMsByPath: Record<string, number>;
}

/** The longest start delay a system/mixed companion track may plausibly have in the preview. */
const MAX_PREVIEW_COMPANION_START_DELAY_SECONDS = 5;

/**
 * How late a companion track starts in the preview. Mic tracks start with the video; an
 * estimate that would put the whole track (or most of it) after the video is ignored.
 */
function previewCompanionStartDelaySeconds(
	sourceAudioPath: string,
	duration: number,
	audioDuration: number | null,
	startDelayMs: number | undefined,
): number {
	if (/\.mic\./i.test(sourceAudioPath)) return 0;
	const rawStartDelaySeconds = estimateCompanionAudioStartDelaySeconds(
		duration,
		audioDuration,
		startDelayMs,
	);
	const implausible =
		Number.isFinite(duration) &&
		(rawStartDelaySeconds >= Math.max(0, duration - 0.01) ||
			rawStartDelaySeconds >
				Math.max(MAX_PREVIEW_COMPANION_START_DELAY_SECONDS, duration * 0.9));
	return implausible ? 0 : rawStartDelaySeconds;
}

/** Seek after a jump, or when paused audio drifts at all, or playing audio drifts far. */
function shouldSeekSourceAudio(
	audio: HTMLAudioElement,
	targetTime: number,
	sync: SourceAudioSync,
): boolean {
	if (audio.seeking) return false;
	if (sync.timelineJumped) return true;
	const drift = Math.abs(audio.currentTime - targetTime);
	return sync.isPlaying ? drift > 0.9 : drift > sync.driftThreshold;
}

function trySeek(audio: HTMLAudioElement, targetTime: number): void {
	try {
		audio.currentTime = targetTime;
	} catch {
		// no-op
	}
}

/** After a seek lands: paused audio re-seeks to the latest target; playing audio resumes. */
function finishSourceAudioSeek(
	audio: HTMLAudioElement,
	targetTime: number,
	shouldPlay: boolean,
	sync: SourceAudioSync,
): void {
	if (sync.cancelled || audio.seeking) return;
	// Playback gets another timeline tick; paused scrubbing does not. Each effect
	// installs the latest target so a skipped seek cannot leave paused audio behind.
	if (!sync.isPlaying && Math.abs(audio.currentTime - targetTime) > sync.driftThreshold) {
		trySeek(audio, targetTime);
		return;
	}
	if (shouldPlay && audio.paused) audio.play().catch(() => undefined);
}

/**
 * Brings one companion source track in line with the preview: volume, start delay, seek,
 * rate, play/pause. Returns the listener it installed for the end of its seek, if any.
 */
export function syncSourceAudioElement(
	audio: HTMLAudioElement,
	sync: SourceAudioSync,
): (() => void) | null {
	if (!audio.src) return null;
	if (!supportsPreviewPlaybackRate(sync.sourcePlaybackRate)) {
		audio.pause();
		return null;
	}
	const sourceAudioPath = audio.dataset.sourceAudioPath ?? "";
	const volume = sync.isCurrentClipMuted ? 0 : sync.previewVolume;
	const targetGain = sync.getSourceTrackPreviewGain(sourceAudioPath) * volume;

	enablePitchPreservingPlayback(audio);
	const audioDuration = resolvePreviewMediaDuration(audio.duration, sync.duration);
	const startDelaySeconds = previewCompanionStartDelaySeconds(
		sourceAudioPath,
		sync.duration,
		audioDuration,
		sync.startDelayMsByPath[sourceAudioPath],
	);
	const beforeAudioStart = sync.currentTime + 0.001 < startDelaySeconds;
	const targetTime = clampMediaTimeToDuration(
		sync.currentTime - startDelaySeconds,
		audioDuration,
	);

	if (shouldSeekSourceAudio(audio, targetTime, sync)) {
		try {
			if (!audio.paused) audio.pause();
			audio.currentTime = targetTime;
		} catch {
			// no-op
		}
	}

	// KISS for companion source tracks: fixed playback rate avoids audible flutter/stutter
	// from continuous micro-corrections on system audio.
	if (Math.abs(audio.playbackRate - sync.sourcePlaybackRate) > 0.001) {
		audio.playbackRate = sync.sourcePlaybackRate;
	}

	const atEnd = audioDuration !== null && targetTime >= audioDuration;
	const shouldPlay = sync.isPlaying && !sync.isCurrentClipMuted && !beforeAudioStart && !atEnd;
	applyPreviewElementGain(audio, targetGain, shouldPlay);
	const finishSeek = () => finishSourceAudioSeek(audio, targetTime, shouldPlay, sync);
	audio.addEventListener("seeked", finishSeek);
	if (shouldPlay) {
		finishSeek();
	} else if (!audio.paused) {
		audio.pause();
	}
	return finishSeek;
}
