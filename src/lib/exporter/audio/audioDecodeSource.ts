import { WebDemuxer } from "web-demuxer";
import {
	countPrimingFrames,
	DECODE_BACKPRESSURE_LIMIT,
	isWavAudioPath,
	OFFLINE_AUDIO_SAMPLE_RATE,
} from "../audioProcessorShared";
import { CapacityWaiters } from "../capacityWaiters";
import { resolveMediaElementSource } from "../localMediaSource";
import type { AudioExportJob } from "./audioExportJob";

function throwIfError(error: Error | null): void {
	if (error) throw error;
}

async function cancelReaderQuietly(reader: ReadableStreamDefaultReader<unknown>): Promise<void> {
	try {
		await reader.cancel();
	} catch {
		/* reader already closed */
	}
}

/** The audio stream's container start time, or undefined when the demuxer cannot tell. */
async function readAudioStreamStartTimeSec(demuxer: WebDemuxer): Promise<number | undefined> {
	try {
		const mediaInfo = await demuxer.getMediaInfo();
		return mediaInfo.streams.find((stream) => stream.codec_type_string === "audio")?.start_time;
	} catch {
		return undefined;
	}
}

function deinterleaveChannel(
	interleaved: Float32Array,
	srcChannels: number,
	channel: number,
	frames: number,
): Float32Array {
	const chData = new Float32Array(frames);
	for (let i = 0; i < frames; i++) {
		chData[i] = interleaved[i * srcChannels + channel];
	}
	return chData;
}

/** Joins each channel's chunks into one `length`-frame AudioBuffer, skipping `skipFrames`. */
function buildAudioBufferFromChunks(
	channelChunks: Float32Array[][],
	length: number,
	skipFrames: number,
	sampleRate: number,
): AudioBuffer {
	const numberOfChannels = channelChunks.length;
	const audioBuffer = new AudioBuffer({ length, numberOfChannels, sampleRate });
	for (let ch = 0; ch < numberOfChannels; ch++) {
		const channelData = audioBuffer.getChannelData(ch);
		let framesToSkip = skipFrames;
		let writeOffset = 0;
		for (const chunk of channelChunks[ch]) {
			const skipped = Math.min(framesToSkip, chunk.length);
			framesToSkip -= skipped;
			channelData.set(chunk.subarray(skipped), writeOffset);
			writeOffset += chunk.length - skipped;
		}
	}
	return audioBuffer;
}

/**
 * Appends `data`'s samples to the per-channel chunk lists (planar or deinterleaved, extra
 * source channels dropped, missing ones silent). Returns its frame count.
 */
function appendAudioDataChannels(
	data: AudioData,
	channelChunks: Float32Array[][],
	numChannels: number,
): number {
	const frames = data.numberOfFrames;
	const dataChannels = Math.min(data.numberOfChannels, numChannels);
	const format = data.format;

	if (format?.includes("planar")) {
		for (let ch = 0; ch < dataChannels; ch++) {
			const size = data.allocationSize({
				planeIndex: ch,
			});
			const bytes = new ArrayBuffer(size);
			data.copyTo(bytes, { planeIndex: ch });
			channelChunks[ch].push(rawToFloat32(bytes, format, frames));
		}
	} else if (format) {
		// Interleaved format — deinterleave into per-channel arrays.
		// Use data.numberOfChannels as stride (not capped dataChannels)
		// since the raw buffer contains all source channels.
		const srcChannels = data.numberOfChannels;
		const size = data.allocationSize({ planeIndex: 0 });
		const bytes = new ArrayBuffer(size);
		data.copyTo(bytes, { planeIndex: 0 });
		const interleaved = rawToFloat32(bytes, format, frames * srcChannels);
		for (let ch = 0; ch < dataChannels; ch++) {
			channelChunks[ch].push(deinterleaveChannel(interleaved, srcChannels, ch, frames));
		}
	}

	// Fill missing channels with silence
	for (let ch = dataChannels; ch < numChannels; ch++) {
		channelChunks[ch].push(new Float32Array(frames));
	}

	return frames;
}

// Convert raw bytes from AudioData to Float32Array based on the sample format.
function rawToFloat32(bytes: ArrayBuffer, format: string, sampleCount: number): Float32Array {
	if (format.startsWith("f32")) {
		return new Float32Array(bytes);
	}
	if (format.startsWith("s16")) {
		const int16 = new Int16Array(bytes);
		const f32 = new Float32Array(sampleCount);
		for (let i = 0; i < sampleCount; i++) {
			f32[i] = int16[i] / 0x8000;
		}
		return f32;
	}
	if (format.startsWith("s32")) {
		const int32 = new Int32Array(bytes);
		const f32 = new Float32Array(sampleCount);
		for (let i = 0; i < sampleCount; i++) {
			f32[i] = int32[i] / 0x80000000;
		}
		return f32;
	}
	if (format.startsWith("u8")) {
		const uint8 = new Uint8Array(bytes);
		const f32 = new Float32Array(sampleCount);
		for (let i = 0; i < sampleCount; i++) {
			f32[i] = (uint8[i] - 128) / 128;
		}
		return f32;
	}
	// Unknown format — attempt float32 interpretation
	return new Float32Array(bytes);
}

/** Reads the audio of the export's media files: decoded PCM, durations and demuxers. */
export class AudioDecodeSource {
	constructor(private readonly job: AudioExportJob) {}

	/**
	 * Decodes a media file's audio: streamed through WebDemuxer and AudioDecoder, or loaded
	 * whole (WAV files, and when streaming fails). Null when it has no decodable audio.
	 */
	async decodeAudioFromUrl(url: string): Promise<AudioBuffer | null> {
		if (isWavAudioPath(url)) {
			return this.bulkDecodeFromUrl(url, OFFLINE_AUDIO_SAMPLE_RATE);
		}
		try {
			const buffer = await this.streamDecodeFromUrl(url);
			if (buffer) return buffer;
		} catch (error) {
			console.warn(
				"[AudioProcessor] Streaming decode failed, falling back to bulk decode:",
				url,
				error,
			);
		}
		return this.bulkDecodeFromUrl(url, OFFLINE_AUDIO_SAMPLE_RATE);
	}

	// Streaming decode via WebDemuxer + AudioDecoder. Decodes audio chunk-by-chunk
	// without loading the entire compressed file into a contiguous ArrayBuffer.
	private async streamDecodeFromUrl(url: string): Promise<AudioBuffer | null> {
		const source = await resolveMediaElementSource(url);
		let demuxer: WebDemuxer | null = null;

		try {
			const wasmUrl = new URL("./wasm/web-demuxer.wasm", window.location.href).href;
			demuxer = new WebDemuxer({ wasmFilePath: wasmUrl });
			await demuxer.load(source.src);

			let audioConfig: AudioDecoderConfig;
			try {
				audioConfig = await demuxer.getDecoderConfig("audio");
			} catch {
				return null; // No audio track
			}

			const sampleRate = audioConfig.sampleRate || 48_000;
			const numChannels = Math.min(audioConfig.numberOfChannels || 2, 2);
			const streamStartTimeSec = await readAudioStreamStartTimeSec(demuxer);

			// Accumulate decoded PCM per channel
			const channelChunks: Float32Array[][] = Array.from({ length: numChannels }, () => []);
			let totalFrames = 0;
			let decodeError: Error | null = null;
			const decodeCapacity = new CapacityWaiters();

			const decoder = new AudioDecoder({
				output: (data: AudioData) => {
					try {
						totalFrames += appendAudioDataChannels(data, channelChunks, numChannels);
					} finally {
						data.close();
						decodeCapacity.notify();
					}
				},
				error: (err: DOMException) => {
					decodeError = new Error(`Streaming audio decode error: ${err.message}`);
					decodeCapacity.notify();
				},
			});

			decoder.configure(audioConfig);

			const audioStream = demuxer.read("audio");
			const reader = audioStream.getReader();

			let firstChunkTimestampUs: number | null = null;
			try {
				firstChunkTimestampUs = await this.feedAudioDecoder(
					reader,
					decoder,
					decodeCapacity,
					() => decodeError,
				);
			} finally {
				decodeCapacity.notify();
				await cancelReaderQuietly(reader);
				if (decoder.state === "configured") {
					decoder.close();
				}
			}

			const primingFrames = Math.min(
				totalFrames,
				countPrimingFrames(streamStartTimeSec, firstChunkTimestampUs, sampleRate),
			);
			if (totalFrames - primingFrames === 0) return null;

			// Build AudioBuffer from accumulated chunks, without the priming frames
			return buildAudioBufferFromChunks(
				channelChunks,
				totalFrames - primingFrames,
				primingFrames,
				sampleRate,
			);
		} finally {
			source.revoke();
			try {
				demuxer?.destroy();
			} catch {
				/* cleanup */
			}
		}
	}

	/**
	 * Feeds every chunk of `reader` to `decoder`, waiting while its queue is full, then flushes
	 * it. Throws the decoder's error. Returns the first chunk's timestamp (null for none).
	 */
	private async feedAudioDecoder(
		reader: ReadableStreamDefaultReader<EncodedAudioChunk>,
		decoder: AudioDecoder,
		decodeCapacity: CapacityWaiters,
		getDecodeError: () => Error | null,
	): Promise<number | null> {
		let firstChunkTimestampUs: number | null = null;
		while (!this.job.cancelled) {
			throwIfError(getDecodeError());
			const { done, value: chunk } = await reader.read();
			if (done || !chunk) break;

			firstChunkTimestampUs ??= chunk.timestamp;
			decoder.decode(chunk);

			while (decoder.decodeQueueSize > DECODE_BACKPRESSURE_LIMIT && !this.job.cancelled) {
				throwIfError(getDecodeError());
				await decodeCapacity.wait();
			}
		}

		if (decoder.state === "configured") {
			await decoder.flush();
		}
		throwIfError(getDecodeError());
		return firstChunkTimestampUs;
	}

	// Bulk decode fallback: loads entire file into memory and uses decodeAudioData.
	private async bulkDecodeFromUrl(url: string, sampleRate: number): Promise<AudioBuffer | null> {
		try {
			const source = await resolveMediaElementSource(url);
			try {
				const response = await fetch(source.src);
				const arrayBuffer = await response.arrayBuffer();
				const tempCtx = new OfflineAudioContext(2, 1, sampleRate);
				return await tempCtx.decodeAudioData(arrayBuffer);
			} finally {
				source.revoke();
			}
		} catch (error) {
			console.warn("[AudioProcessor] Failed to decode audio from URL:", url, error);
			return null;
		}
	}

	// Get the duration of a media file by loading only its metadata.
	async getMediaDurationSec(url: string): Promise<number> {
		const source = await resolveMediaElementSource(url);
		try {
			const media = document.createElement("video");
			media.preload = "metadata";
			media.src = source.src;

			return await new Promise<number>((resolve, reject) => {
				const timeout = setTimeout(() => {
					cleanup();
					media.src = "";
					media.load();
					reject(new Error("Timed out getting media duration (30s)"));
				}, 30_000);

				const onLoaded = () => {
					cleanup();
					const duration = media.duration;
					media.src = "";
					media.load();
					resolve(Number.isFinite(duration) ? duration : 0);
				};
				const onError = () => {
					cleanup();
					media.src = "";
					media.load();
					reject(new Error("Failed to get media duration"));
				};
				const cleanup = () => {
					clearTimeout(timeout);
					media.removeEventListener("loadedmetadata", onLoaded);
					media.removeEventListener("error", onError);
				};

				media.addEventListener("loadedmetadata", onLoaded);
				media.addEventListener("error", onError, { once: true });
			});
		} finally {
			source.revoke();
		}
	}

	// Loads a sidecar audio file into a WebDemuxer for direct transcoding (avoiding real-time rendering).
	async loadAudioFileDemuxer(audioPath: string): Promise<WebDemuxer | null> {
		try {
			const source = await resolveMediaElementSource(audioPath);
			try {
				const wasmUrl = new URL("./wasm/web-demuxer.wasm", window.location.href).href;
				const demuxer = new WebDemuxer({ wasmFilePath: wasmUrl });
				await demuxer.load(source.src);
				return demuxer;
			} finally {
				source.revoke();
			}
		} catch (error) {
			console.warn("[AudioProcessor] Failed to create demuxer for sidecar audio:", error);
			return null;
		}
	}
}
