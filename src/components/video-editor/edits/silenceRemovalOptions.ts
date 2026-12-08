/** Pause lengths offered in the UI (ms). The detector reports pauses from 0.5 s. */
export const SILENCE_LENGTH_OPTIONS_MS = [500, 1000, 2000] as const;
const DEFAULT_MIN_SILENCE_MS = 1000;
/** Noise floor (dBFS): quieter audio counts as a pause. -30 dB is the caption pipeline's. */
const DEFAULT_SILENCE_THRESHOLD_DB = -30;
export const SILENCE_THRESHOLD_MIN_DB = -60;
export const SILENCE_THRESHOLD_MAX_DB = -20;

export interface SilenceRemovalOptions {
	removeSilences: boolean;
	removeFillers: boolean;
	/** Only pauses at least this long (ms) are cut. */
	minSilenceMs: number;
	/** Audio quieter than this (dBFS, whole dB in -60…-20) counts as silence. */
	thresholdDb: number;
}

export const DEFAULT_SILENCE_REMOVAL_OPTIONS: SilenceRemovalOptions = {
	removeSilences: true,
	removeFillers: true,
	minSilenceMs: DEFAULT_MIN_SILENCE_MS,
	thresholdDb: DEFAULT_SILENCE_THRESHOLD_DB,
};

/** Remembered options (editor preferences), with anything missing or out of range reset. */
export function normalizeSilenceRemovalOptions(candidate: unknown): SilenceRemovalOptions {
	const raw =
		candidate && typeof candidate === "object"
			? (candidate as Partial<SilenceRemovalOptions>)
			: {};
	const defaults = DEFAULT_SILENCE_REMOVAL_OPTIONS;
	return {
		removeSilences:
			typeof raw.removeSilences === "boolean" ? raw.removeSilences : defaults.removeSilences,
		removeFillers:
			typeof raw.removeFillers === "boolean" ? raw.removeFillers : defaults.removeFillers,
		minSilenceMs: (SILENCE_LENGTH_OPTIONS_MS as readonly number[]).includes(
			raw.minSilenceMs as number,
		)
			? (raw.minSilenceMs as number)
			: defaults.minSilenceMs,
		thresholdDb:
			typeof raw.thresholdDb === "number" && Number.isFinite(raw.thresholdDb)
				? Math.min(
						SILENCE_THRESHOLD_MAX_DB,
						Math.max(SILENCE_THRESHOLD_MIN_DB, Math.round(raw.thresholdDb)),
					)
				: defaults.thresholdDb,
	};
}
