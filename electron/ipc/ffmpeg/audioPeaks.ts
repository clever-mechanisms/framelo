import { spawn } from "node:child_process";
import { settleFfmpegAudioRead } from "./audioRead";

/** Decode rate for waveforms; matches the renderer's previous OfflineAudioContext rate. */
const AUDIO_PEAKS_SAMPLE_RATE = 8000;
/** Peak resolution sent to the renderer, which reduces it to the timeline's bin count. */
const AUDIO_PEAKS_PER_SECOND = 1000;
const SAMPLES_PER_PEAK = AUDIO_PEAKS_SAMPLE_RATE / AUDIO_PEAKS_PER_SECOND;
const CHANNELS = 2;
const BYTES_PER_FRAME = CHANNELS * Float32Array.BYTES_PER_ELEMENT;

export type AudioPeaksResult = {
	/** Max absolute sample per 1 ms, over both channels. */
	peaks: Float32Array;
	durationMs: number;
};

/**
 * Streams the first audio track through ffmpeg at 8 kHz and keeps only per-millisecond
 * peaks. The renderer used to fetch the whole file and decodeAudioData it, which for a
 * recording without an audio sidecar meant buffering the entire video (a 20-minute
 * 3440x1440 recording took the editor renderer to ~2.8 GB). Returns null when the file
 * has no audio track.
 */
export function computeAudioPeaks(
	ffmpegPath: string,
	filePath: string,
	options: { timeoutMs?: number } = {},
): Promise<AudioPeaksResult | null> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			ffmpegPath,
			[
				"-v",
				"error",
				"-nostdin",
				"-i",
				filePath,
				"-map",
				"0:a:0",
				"-vn",
				"-ac",
				String(CHANNELS),
				"-ar",
				String(AUDIO_PEAKS_SAMPLE_RATE),
				"-f",
				"f32le",
				// Write full I/O buffers instead of one small write per audio frame: tens of
				// thousands fewer pipe wakeups (main-process CPU ~300 -> ~50 ms for 20 min).
				"-flush_packets",
				"0",
				"pipe:1",
			],
			{ stdio: ["ignore", "pipe", "pipe"] },
		);

		let chunks: Float32Array[] = [];
		let current = new Float32Array(64 * 1024);
		let currentLength = 0;
		let peak = 0;
		let samplesInPeak = 0;
		let totalFrames = 0;
		let leftover: Buffer | null = null;
		let stderr = "";

		const pushPeak = () => {
			if (currentLength === current.length) {
				chunks.push(current);
				current = new Float32Array(current.length);
				currentLength = 0;
			}
			current[currentLength++] = peak;
			peak = 0;
			samplesInPeak = 0;
		};

		child.stdout.on("data", (data: Buffer) => {
			const buffer: Buffer = leftover ? Buffer.concat([leftover, data]) : data;
			const usable = buffer.length - (buffer.length % BYTES_PER_FRAME);
			leftover = usable < buffer.length ? Buffer.from(buffer.subarray(usable)) : null;
			// A copy aligns the samples for a typed view: several times faster than
			// readFloatLE, and this loop runs on the main process's thread.
			const samples = new Float32Array(
				buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + usable),
			);
			for (let index = 0; index < samples.length; index += CHANNELS) {
				const left = Math.abs(samples[index]);
				const right = Math.abs(samples[index + 1]);
				const value = Math.max(left, right);
				if (value > peak) peak = value;
				if (++samplesInPeak === SAMPLES_PER_PEAK) pushPeak();
			}
			totalFrames += usable / BYTES_PER_FRAME;
		});
		child.stderr.on("data", (data: Buffer) => {
			if (stderr.length < 4096) stderr += data.toString();
		});

		const collectPeaks = (): AudioPeaksResult => {
			if (samplesInPeak > 0) pushPeak();
			const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0) + currentLength;
			const peaks = new Float32Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				peaks.set(chunk, offset);
				offset += chunk.length;
			}
			peaks.set(current.subarray(0, currentLength), offset);
			chunks = [];
			return { peaks, durationMs: (totalFrames / AUDIO_PEAKS_SAMPLE_RATE) * 1000 };
		};

		settleFfmpegAudioRead(child, {
			timeoutMs: options.timeoutMs ?? 120_000,
			timeoutMessage: "Timed out computing audio peaks",
			readStderr: () => stderr,
			onSuccess: collectPeaks,
			resolve,
			reject,
		});
	});
}
