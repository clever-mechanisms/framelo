// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/project/src/configuration.rs
// (VoiceIsolation levels and strengths), crates/audio/src/voice.rs (wet/dry mix of the cleaned
// and the time-aligned raw mic, preroll), crates/editor/src/export_audio.rs (when the mic is
// cleaned). Cap cleans with RNNoise; Framelo runs FFmpeg's model-free `afftdn` instead (no model
// with a verified license ships for FFmpeg's `arnndn`), so the denoiser differs while the levels,
// the mix and the gating follow Cap.

import type {
	CleanMicTrackResponse,
	MicNoiseRemovalLevel,
	VoiceCleanupResult,
} from "../../shared/domain/voiceCleanup";

export type { CleanMicTrackResponse, MicNoiseRemovalLevel, VoiceCleanupResult };

export const MIC_NOISE_REMOVAL_LEVELS: readonly MicNoiseRemovalLevel[] = [
	"off",
	"light",
	"balanced",
	"strong",
];

export const DEFAULT_MIC_NOISE_REMOVAL: MicNoiseRemovalLevel = "off";

/** Cap `VoiceIsolation::strength`: share of the cleaned signal in the output. */
const VOICE_ISOLATION_STRENGTH: Record<Exclude<MicNoiseRemovalLevel, "off">, number> = {
	light: 0.7,
	balanced: 0.9,
	strong: 0.98,
};

/** Cap `VoiceEnhancer::with_settings` falls back to this wet amount when it is not finite. */
const DEFAULT_WET = 0.9;

/** Cap only cleans the mic while its volume is above -30 dB (`mic_volume_db > -30.0`). */
const VOICE_CLEANUP_MIN_MIC_VOLUME_DB = -30;

/** Cap's RNNoise frame (`FRAME_SIZE`, 10 ms at 48 kHz); used here as the analysis frame. */
export const VOICE_CLEANUP_FRAME_SAMPLES = 480;

/** Cap `VOICE_PREROLL_SAMPLES`: here, the length of the noise sample the denoiser learns from. */
export const VOICE_CLEANUP_PREROLL_SAMPLES = 24_000;

/** Everything runs at 48 kHz, the rate Cap's frames assume and the exporters mix at. */
export const VOICE_CLEANUP_SAMPLE_RATE = 48_000;

/** Frames quieter than this are digital silence (padding, a muted device), not room noise. */
const VOICE_CLEANUP_DIGITAL_SILENCE_DB = -90;

/**
 * The quietest stretch must sit this far below the voice level, or the recording has no pause
 * to learn the noise from (continuous speech or music, or only noise) and cleaning it would eat
 * the voice.
 */
const VOICE_CLEANUP_MIN_CONTRAST_DB = 6;

/**
 * Percentile of the audible frames taken as the voice level. Not the median: a take that is
 * mostly pauses (typical for screen recordings) has a noise frame as its median, which would
 * report "no pause" exactly when there are the most pauses.
 */
const VOICE_CLEANUP_VOICE_LEVEL_PERCENTILE = 0.95;

/**
 * afftdn noise floor above the measured noise RMS. Swept 8-14 dB on white, pink and brown noise
 * under tone bursts: 12 cleans pink noise 27 dB in pauses while white noise still loses little of
 * the voice (higher offsets start to eat it).
 */
const VOICE_CLEANUP_NOISE_FLOOR_OFFSET_DB = 12;

/** afftdn reduction of the fully cleaned signal; above Strong's 34 dB so the mix sets the level. */
export const VOICE_CLEANUP_REDUCTION_DB = 40;

/** Bumped whenever the processing changes, so cached files from older versions are not reused. */
const VOICE_CLEANUP_ENGINE_VERSION = "afftdn-1";

/** FFmpeg filters the cleanup graph needs; the main process checks the binary has all of them. */
export const VOICE_CLEANUP_REQUIRED_FILTERS = [
	"afftdn",
	"amix",
	"apad",
	"aresample",
	"asendcmd",
	"asetpts",
	"asplit",
	"atrim",
	"concat",
] as const;

export function normalizeMicNoiseRemoval(value: unknown): MicNoiseRemovalLevel {
	return typeof value === "string" &&
		(MIC_NOISE_REMOVAL_LEVELS as readonly string[]).includes(value)
		? (value as MicNoiseRemovalLevel)
		: DEFAULT_MIC_NOISE_REMOVAL;
}

/** Share of the cleaned signal for a level (0 when off). */
export function getVoiceIsolationWet(level: MicNoiseRemovalLevel): number {
	if (level === "off") return 0;
	const wet = VOICE_ISOLATION_STRENGTH[level];
	return Number.isFinite(wet) ? Math.max(0, Math.min(1, wet)) : DEFAULT_WET;
}

/** Whether the mic gets cleaned: a level is on and the mic is audible (Cap's -30 dB gate). */
export function shouldCleanMic(level: MicNoiseRemovalLevel, micVolume: number): boolean {
	if (level === "off") return false;
	if (!Number.isFinite(micVolume) || micVolume <= 0) return false;
	return 20 * Math.log10(micVolume) > VOICE_CLEANUP_MIN_MIC_VOLUME_DB;
}

export type NoiseProfileWindow = {
	/** First sample of the quietest stretch (48 kHz). */
	startSample: number;
	sampleCount: number;
	/** RMS of that stretch in dBFS. */
	noiseDb: number;
	/** Voice level: RMS of the 95th-percentile audible frame in dBFS. */
	typicalDb: number;
};

function toDb(meanSquare: number) {
	return 10 * Math.log10(Math.max(meanSquare, 1e-20));
}

/** A frame's mean square, with non-finite and non-positive values read as silence (0). */
function readMeanSquare(raw: number): number {
	return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * Slides a `span`-frame window over the frames: the earliest quietest window without digital
 * silence (`bestStart` -1 when none) and every audible frame's mean square.
 */
function scanQuietestStretch(
	frameMeanSquares: ArrayLike<number>,
	span: number,
): { bestStart: number; bestSum: number; audible: number[] } {
	const silence = 10 ** (VOICE_CLEANUP_DIGITAL_SILENCE_DB / 10);
	const audible: number[] = [];
	let bestStart = -1;
	let bestSum = Number.POSITIVE_INFINITY;
	let sum = 0;
	let silentInWindow = 0;
	for (let index = 0; index < frameMeanSquares.length; index += 1) {
		const value = readMeanSquare(frameMeanSquares[index]);
		const isSilent = value <= silence;
		if (!isSilent) audible.push(value);
		sum += value;
		silentInWindow += isSilent ? 1 : 0;
		if (index >= span) {
			const leavingValue = readMeanSquare(frameMeanSquares[index - span]);
			sum -= leavingValue;
			silentInWindow -= leavingValue <= silence ? 1 : 0;
		}
		// The running sum drifts by rounding; only a clearly quieter stretch replaces the best,
		// so equal stretches keep the earliest.
		if (index >= span - 1 && silentInWindow === 0 && sum < bestSum * (1 - 1e-9)) {
			bestSum = sum;
			bestStart = index - span + 1;
		}
	}
	return { bestStart, bestSum, audible };
}

/**
 * Finds the quietest stretch of `VOICE_CLEANUP_PREROLL_SAMPLES` that contains no digital silence,
 * from the mean square of each 480-sample frame. Returns null when there is none (too short,
 * silent) or when it is not clearly quieter than the voice (nothing to learn the noise from).
 * Ties keep the earliest stretch, so the result is deterministic.
 */
export function findNoiseProfileWindow(
	frameMeanSquares: ArrayLike<number>,
): NoiseProfileWindow | null {
	const span = VOICE_CLEANUP_PREROLL_SAMPLES / VOICE_CLEANUP_FRAME_SAMPLES;
	const count = frameMeanSquares.length;
	if (count < span) return null;

	const { bestStart, bestSum, audible } = scanQuietestStretch(frameMeanSquares, span);
	if (bestStart < 0 || audible.length === 0) return null;

	audible.sort((left, right) => left - right);
	const typicalDb = toDb(
		audible[Math.floor((audible.length - 1) * VOICE_CLEANUP_VOICE_LEVEL_PERCENTILE)],
	);
	const noiseDb = toDb(Math.max(bestSum, 0) / span);
	if (typicalDb - noiseDb < VOICE_CLEANUP_MIN_CONTRAST_DB) return null;

	return {
		startSample: bestStart * VOICE_CLEANUP_FRAME_SAMPLES,
		sampleCount: VOICE_CLEANUP_PREROLL_SAMPLES,
		noiseDb,
		typicalDb,
	};
}

/** Running per-frame mean square of mono f32 samples, fed in chunks of any size. */
export class FrameEnergyMeter {
	private readonly energies: number[] = [];
	private frameSum = 0;
	private frameFill = 0;

	push(samples: Float32Array) {
		for (const value of samples) {
			const sample = Number.isFinite(value) ? value : 0;
			this.frameSum += sample * sample;
			this.frameFill += 1;
			if (this.frameFill === VOICE_CLEANUP_FRAME_SAMPLES) {
				this.energies.push(this.frameSum / VOICE_CLEANUP_FRAME_SAMPLES);
				this.frameSum = 0;
				this.frameFill = 0;
			}
		}
	}

	/** Mean squares of every complete frame (a trailing partial frame is dropped). */
	frames(): number[] {
		return this.energies;
	}
}

/** afftdn noise floor for a measured noise level, inside afftdn's -80..-20 dB range. */
export function getVoiceCleanupNoiseFloorDb(noiseDb: number): number {
	const floor = Number.isFinite(noiseDb) ? noiseDb + VOICE_CLEANUP_NOISE_FLOOR_OFFSET_DB : -50;
	return Math.round(Math.max(-80, Math.min(-20, floor)) * 10) / 10;
}

function formatNumber(value: number) {
	return Number(value.toFixed(4)).toString();
}

/**
 * FFmpeg filter graph that cleans input 0 (the whole mic file) with a noise sample read from
 * input 1 (the same file seeked to the quietest stretch):
 *
 * - the noise sample is played first so afftdn learns the room noise before the recording starts
 *   (afftdn `sample_noise`), then cut off again;
 * - afftdn's latency is padded at the end and cut at the start, so the cleaned audio lines up with
 *   the raw audio sample for sample and keeps the file's length (Cap delays the raw side by
 *   RNNoise's `DELAY_SAMPLES` for the same reason);
 * - Cap's mix: `clean * wet + raw * (1 - wet)`.
 *
 * `alignToStart` pads a late first sample with silence, so the copy starts where the source's
 * timeline starts (a video's own audio track can begin a few ms after its first frame).
 * The output label is `[out]`.
 */
export function buildVoiceCleanupFilterGraph(options: {
	level: Exclude<MicNoiseRemovalLevel, "off">;
	latencySamples: number;
	noise: Pick<NoiseProfileWindow, "sampleCount" | "noiseDb">;
	alignToStart?: boolean;
}): string {
	const wet = getVoiceIsolationWet(options.level);
	const dry = Math.max(0, 1 - wet);
	const latency = Math.max(0, Math.round(options.latencySamples));
	const noiseSamples = Math.max(1, Math.round(options.noise.sampleCount));
	const sampleRate = VOICE_CLEANUP_SAMPLE_RATE;
	// Stop learning one frame before the recording starts, so none of it leaks into the profile.
	const learnUntilSec = Math.max(0, (noiseSamples - VOICE_CLEANUP_FRAME_SAMPLES) / sampleRate);
	const noiseFloorDb = getVoiceCleanupNoiseFloorDb(options.noise.noiseDb);
	return [
		`[0:a]aresample=${sampleRate}${options.alignToStart ? ":first_pts=0" : ""},asplit=2[raw][main]`,
		`[1:a]aresample=${sampleRate},atrim=end_sample=${noiseSamples},apad=whole_len=${noiseSamples},asetpts=PTS-STARTPTS[noise]`,
		[
			"[noise][main]concat=n=2:v=0:a=1",
			`apad=pad_len=${latency}`,
			"asendcmd=c='0 afftdn sn start'",
			`asendcmd=c='${formatNumber(learnUntilSec)} afftdn sn stop'`,
			`afftdn=nr=${VOICE_CLEANUP_REDUCTION_DB}:nf=${formatNumber(noiseFloorDb)}`,
			`atrim=start_sample=${noiseSamples + latency}`,
			"asetpts=PTS-STARTPTS[clean]",
		].join(","),
		`[clean][raw]amix=inputs=2:weights='${formatNumber(wet)} ${formatNumber(dry)}':normalize=0:duration=longest[out]`,
	].join(";");
}

/**
 * The cleaned file keeps the routing name of what it replaces, so every exporter routes it like
 * the original: `.mic.` for a mic sidecar, and a name without `.mic.`/`.system.` (the "mixed"
 * track, see `getSourceTrackIdFromPath`) for a recording's own audio track, which it then
 * replaces instead of playing next to it.
 */
export function getVoiceCleanupTrackSuffix(source: {
	recordingTrack?: boolean;
}): "mic" | "recording" {
	return source.recordingTrack === true ? "recording" : "mic";
}

export function getVoiceCleanupOutputExtension(inputPath: string): "wav" | "m4a" {
	return inputPath.toLowerCase().endsWith(".wav") ? "wav" : "m4a";
}

/** Identity of a cleaned file: the source file's state, the level and the engine version. */
export function getVoiceCleanupFingerprint(input: {
	sourcePath: string;
	size: number;
	mtimeMs: number;
	level: MicNoiseRemovalLevel;
}): string {
	return [
		VOICE_CLEANUP_ENGINE_VERSION,
		input.level,
		input.sourcePath,
		Math.round(input.size),
		Math.round(input.mtimeMs),
	].join("|");
}
