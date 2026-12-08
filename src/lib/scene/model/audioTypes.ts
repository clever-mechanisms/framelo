export interface AudioPeaksData {
	durationMs: number;
	peaks: Float32Array;
}

type SourceAudioTrackId = "mixed" | "system" | "mic" | (string & {});

interface SourceAudioTrackSetting {
	volume: number;
	normalize: boolean;
}

export type SourceAudioTrackSettings = Record<string, SourceAudioTrackSetting>;

/** A clip on an added audio track (music, voice-over). */
export interface AudioRegion {
	id: string;
	startMs: number;
	endMs: number;
	audioPath: string;
	volume: number;
	normalize?: boolean;
	fadeInMs?: number;
	fadeOutMs?: number;
	trackIndex?: number;
}

interface SourceAudioTrackMetaItem {
	id: SourceAudioTrackId;
	label: string;
}

export type SourceAudioTrackMeta = SourceAudioTrackMetaItem[];

export interface SourceAudioTrackWithPeaks extends SourceAudioTrackMetaItem {
	/** Null while the waveform is not loaded (hidden track, or still decoding). */
	peaks: AudioPeaksData | null;
}

export const SOURCE_AUDIO_FALLBACK_TOAST_ID = "source-audio-fallback-error";
export const SOURCE_AUDIO_SILENT_TOAST_ID = "source-audio-silent";

/** Target active-signal RMS loudness (roughly equivalent to -16 LUFS for speech). */
export const AUDIO_NORMALIZE_TARGET_DBFS = -16;
/** Silence gate floor below which frames are excluded from loudness measurement. */
export const AUDIO_NORMALIZE_GATE_DBFS = -50;
/** Maximum makeup boost applied by loudness normalization (+18 dB ≈ 7.94x). */
export const AUDIO_NORMALIZE_MAX_GAIN_DB = 18;
/** Maximum attenuation applied by loudness normalization (-12 dB ≈ 0.25x). */
export const AUDIO_NORMALIZE_MIN_GAIN_DB = -12;
/** True-peak / soft-limiter ceiling for normalized audio (-1 dBFS ≈ 0.891). */
const AUDIO_NORMALIZE_PEAK_CEILING_DBFS = -1;
export const AUDIO_NORMALIZE_MAX_GAIN = 10 ** (AUDIO_NORMALIZE_MAX_GAIN_DB / 20);
export const AUDIO_NORMALIZE_MIN_GAIN = 10 ** (AUDIO_NORMALIZE_MIN_GAIN_DB / 20);
export const AUDIO_NORMALIZE_PEAK_CEILING_LINEAR = 10 ** (AUDIO_NORMALIZE_PEAK_CEILING_DBFS / 20);

/** Maximum allowed fade-in or fade-out duration on an added audio clip (5 seconds). */
export const AUDIO_FADE_MAX_MS = 5000;

/** Clamps a user-configured fade duration to `[0, AUDIO_FADE_MAX_MS]` in whole milliseconds. */
export function clampAudioFadeMs(value: number | undefined): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return 0;
	}
	return Math.min(AUDIO_FADE_MAX_MS, Math.round(value));
}

/**
 * When `fadeInMs + fadeOutMs` exceeds `durationMs`, both are scaled proportionally so
 * the fade-in ends exactly where the fade-out begins.
 */
export function resolveEffectiveAudioFadeMs(
	durationMs: number,
	fadeInMs?: number,
	fadeOutMs?: number,
): { fadeInMs: number; fadeOutMs: number } {
	if (!Number.isFinite(durationMs) || durationMs <= 0) {
		return { fadeInMs: 0, fadeOutMs: 0 };
	}
	const clampedIn = clampAudioFadeMs(fadeInMs);
	const clampedOut = clampAudioFadeMs(fadeOutMs);
	const total = clampedIn + clampedOut;
	if (total <= durationMs) {
		return { fadeInMs: clampedIn, fadeOutMs: clampedOut };
	}
	const scale = durationMs / total;
	return {
		fadeInMs: clampedIn * scale,
		fadeOutMs: clampedOut * scale,
	};
}

/** Linear fade gain multiplier in `[0, 1]` at `offsetMs` into a clip of length `durationMs`. */
export function computeAudioFadeEnvelope(
	offsetMs: number,
	durationMs: number,
	fadeInMs?: number,
	fadeOutMs?: number,
): number {
	if (!Number.isFinite(durationMs) || durationMs <= 0) {
		return 1;
	}
	const { fadeInMs: effIn, fadeOutMs: effOut } = resolveEffectiveAudioFadeMs(
		durationMs,
		fadeInMs,
		fadeOutMs,
	);
	if (effIn <= 0 && effOut <= 0) {
		return 1;
	}
	const clampedOffset = Math.max(
		0,
		Math.min(durationMs, Number.isFinite(offsetMs) ? offsetMs : 0),
	);
	if (effIn > 0 && clampedOffset < effIn) {
		return clampedOffset / effIn;
	}
	if (effOut > 0 && clampedOffset > durationMs - effOut) {
		return (durationMs - clampedOffset) / effOut;
	}
	return 1;
}
