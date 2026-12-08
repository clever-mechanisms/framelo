import { spawn } from "node:child_process";
import { settleFfmpegAudioRead } from "../ffmpeg/audioRead";
import {
	parseSilenceIntervals,
	SILENCE_DETECT_MIN_S,
	SILENCE_NOISE_DB,
	type SilenceInterval,
} from "./silence";

/**
 * Silences of a recording's audible mix, for "Remove silences". Each audio source (the
 * recording's own track, the microphone and system sidecars) runs through ffmpeg
 * `silencedetect` with the caption pipeline's minimum length and the noise floor picked in
 * the editor (the caption pipeline's -30 dB by default); a span is silent only when every
 * source is silent there. Sidecars start `startDelayMs` into the video (the same offset
 * playback and export apply), so their silences are shifted onto video time, and a source
 * counts as silent before it starts and after it ends.
 */

/** Noise floors the editor offers (dBFS). */
const SILENCE_NOISE_DB_MIN = -60;
const SILENCE_NOISE_DB_MAX = -20;

/** A requested noise floor, whole dB within the offered range; -30 dB when missing. */
export function resolveSilenceNoiseDb(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return SILENCE_NOISE_DB;
	return Math.min(SILENCE_NOISE_DB_MAX, Math.max(SILENCE_NOISE_DB_MIN, Math.round(value)));
}

export interface RecordingAudioSource {
	path: string;
	/** Where the source starts on the video's timeline (ms). */
	startDelayMs: number;
}

export interface SourceSilences {
	/** Silences in the source's own time (ms); the last one may run to infinity. */
	silences: SilenceInterval[];
	/** Length of the source (ms), when ffmpeg reported it. */
	durationMs: number | null;
}

/** ffmpeg's `Duration: HH:MM:SS.ss` line of the first input, in ms. */
export function parseMediaDurationMs(stderr: string): number | null {
	const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
	if (!match) return null;
	const [, hours, minutes, seconds] = match;
	const ms = Math.round(
		(Number(hours) * 3600 + Number(minutes) * 60 + Number.parseFloat(seconds)) * 1000,
	);
	return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * A source's silences from ffmpeg's stderr. Recent ffmpeg (5+, the bundled 6.0 included)
 * closes a silence still open at end of input with a `silence_end` at the last sample, a few
 * ms before the container ends, so a recording that ends quiet would keep a sliver of
 * "sound" at its end and the trailing pause could never be cut to the edge. That flushed end
 * is printed after the final `size=… time=…` report (and is at or past its `time=`), and is
 * turned back into "silent to the end of the audio".
 */
export function parseSourceSilences(stderr: string): SourceSilences {
	const silences = parseSilenceIntervals(stderr);
	const last = silences.at(-1);
	if (last && Number.isFinite(last.endMs)) {
		const reports = [
			...stderr.matchAll(/(?:^|[\r\n])size=[^\r\n]*?time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/g),
		];
		const finalReport = reports.at(-1);
		if (finalReport?.index !== undefined) {
			const [, hours, minutes, seconds] = finalReport;
			const reportMs =
				(Number(hours) * 3600 + Number(minutes) * 60 + Number.parseFloat(seconds)) * 1000;
			const lastEndIndex = stderr.lastIndexOf("silence_end:");
			if (lastEndIndex > finalReport.index || last.endMs >= reportMs) {
				last.endMs = Number.POSITIVE_INFINITY;
			}
		}
	}
	return { silences, durationMs: parseMediaDurationMs(stderr) };
}

/** A source's silences on the video's timeline, including before its start and after its end. */
export function toVideoTimeSilences(
	source: SourceSilences,
	startDelayMs: number,
): SilenceInterval[] {
	const delay = Number.isFinite(startDelayMs) && startDelayMs > 0 ? startDelayMs : 0;
	const spans: SilenceInterval[] = [];
	if (delay > 0) spans.push({ startMs: 0, endMs: delay });
	for (const silence of source.silences) {
		spans.push({ startMs: silence.startMs + delay, endMs: silence.endMs + delay });
	}
	if (source.durationMs !== null) {
		spans.push({ startMs: source.durationMs + delay, endMs: Number.POSITIVE_INFINITY });
	}
	return mergeSilences(spans);
}

function mergeSilences(spans: SilenceInterval[]): SilenceInterval[] {
	const sorted = spans
		.filter((span) => span.endMs > span.startMs)
		.sort((left, right) => left.startMs - right.startMs);
	const merged: SilenceInterval[] = [];
	for (const span of sorted) {
		const last = merged.at(-1);
		if (last && span.startMs <= last.endMs) {
			last.endMs = Math.max(last.endMs, span.endMs);
		} else {
			merged.push({ ...span });
		}
	}
	return merged;
}

/** Spans silent in every list (each list sorted and non-overlapping). */
export function intersectSilenceLists(lists: readonly SilenceInterval[][]): SilenceInterval[] {
	if (lists.length === 0) return [];
	return lists.slice(1).reduce<SilenceInterval[]>((acc, list) => {
		const result: SilenceInterval[] = [];
		let i = 0;
		let j = 0;
		while (i < acc.length && j < list.length) {
			const startMs = Math.max(acc[i].startMs, list[j].startMs);
			const endMs = Math.min(acc[i].endMs, list[j].endMs);
			if (endMs > startMs) result.push({ startMs, endMs });
			if (acc[i].endMs < list[j].endMs) i++;
			else j++;
		}
		return result;
	}, mergeSilences(lists[0]));
}

/**
 * Combine per-source silences into the recording's silences on video time. Spans shorter
 * than the detector's own minimum (an intersection can make them shorter) are dropped, and
 * the result is clamped to `videoDurationMs` when it is known.
 */
export function combineSourceSilences(
	sources: ReadonlyArray<{ silences: SourceSilences; startDelayMs: number }>,
	videoDurationMs?: number | null,
): SilenceInterval[] {
	const limit =
		videoDurationMs && Number.isFinite(videoDurationMs) && videoDurationMs > 0
			? videoDurationMs
			: Number.POSITIVE_INFINITY;
	return intersectSilenceLists(
		sources.map((source) => toVideoTimeSilences(source.silences, source.startDelayMs)),
	)
		.map((span) => ({ startMs: span.startMs, endMs: Math.min(span.endMs, limit) }))
		.filter((span) => span.endMs - span.startMs >= SILENCE_DETECT_MIN_S * 1000);
}

/**
 * Run `silencedetect` on one file's first audio track. Resolves null when the file has no
 * audio track.
 */
function detectSourceSilences(
	ffmpegPath: string,
	filePath: string,
	options: { timeoutMs?: number; noiseDb?: number } = {},
): Promise<SourceSilences | null> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			ffmpegPath,
			[
				"-hide_banner",
				"-nostdin",
				"-nostats",
				"-i",
				filePath,
				"-map",
				"0:a:0",
				"-vn",
				"-sn",
				"-dn",
				"-af",
				`silencedetect=noise=${resolveSilenceNoiseDb(options.noiseDb)}dB:d=${SILENCE_DETECT_MIN_S}`,
				"-f",
				"null",
				"-",
			],
			{ stdio: ["ignore", "ignore", "pipe"] },
		);
		let stderr = "";
		child.stderr.on("data", (data: Buffer) => {
			stderr += data.toString();
		});
		settleFfmpegAudioRead(child, {
			timeoutMs: options.timeoutMs ?? 5 * 60 * 1000,
			timeoutMessage: "Timed out detecting silences",
			readStderr: () => stderr,
			stderrTail: 2000,
			onSuccess: () => parseSourceSilences(stderr),
			resolve,
			reject,
		});
	});
}

export type RecordingSilencesResult =
	| { hasAudio: false }
	| { hasAudio: true; silences: SilenceInterval[] };

/** Silences of the audible mix of `sources`, on the video's timeline. */
export async function detectRecordingSilences(
	ffmpegPath: string,
	sources: readonly RecordingAudioSource[],
	videoDurationMs?: number | null,
	options: { noiseDb?: number } = {},
): Promise<RecordingSilencesResult> {
	const detected = await Promise.all(
		sources.map(async (source) => {
			const silences = await detectSourceSilences(ffmpegPath, source.path, {
				noiseDb: options.noiseDb,
			});
			return silences ? { silences, startDelayMs: source.startDelayMs } : null;
		}),
	);
	const withAudio = detected.filter((entry) => entry !== null);
	if (withAudio.length === 0) return { hasAudio: false };
	return { hasAudio: true, silences: combineSourceSilences(withAudio, videoDurationMs) };
}
