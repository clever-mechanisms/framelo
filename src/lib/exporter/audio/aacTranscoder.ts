import type { WebDemuxer } from "web-demuxer";
import {
	AUDIO_BITRATE,
	computeTrimOffset,
	DECODE_BACKPRESSURE_LIMIT,
	ENCODE_BACKPRESSURE_LIMIT,
	isInTrimRegion,
	MP4_AUDIO_CODEC,
	OFFLINE_AUDIO_SAMPLE_RATE,
	OFFLINE_ENCODE_CHUNK_FRAMES,
	type PreparedOfflineRender,
	type TrimLikeRegion,
} from "../audioProcessorShared";
import { CapacityWaiters } from "../capacityWaiters";
import type { VideoMuxer } from "../muxer";
import type { AudioExportJob } from "./audioExportJob";
import type { OfflineAudioMixer } from "./offlineMixer";

interface TranscodeAudioOptions {
	observeChunkTimestampUs?: (timestampUs: number) => void;
	shouldSkipChunk?: (timestampMs: number) => boolean;
	transformAudioData?: (data: AudioData) => AudioData | null;
}

/** The queues and errors one `transcodeAudioStream` call shares with its codec callbacks. */
class AudioTranscodeSession {
	readonly pendingFrames: AudioData[] = [];
	readonly capacity = new CapacityWaiters();
	decodeError: Error | null = null;
	encodeError: Error | null = null;
	muxError: Error | null = null;
	pendingMuxing = Promise.resolve();
	wroteAudio = false;

	constructor(private readonly isCancelled: () => boolean) {}

	failIfNeeded(): void {
		if (this.decodeError) throw this.decodeError;
		if (this.encodeError) throw this.encodeError;
		if (this.muxError) throw this.muxError;
	}

	/** Queues a decoded frame (after `transform`) for encoding; drops it after a failure. */
	acceptDecoded(
		data: AudioData,
		transform: ((data: AudioData) => AudioData | null) | undefined,
	): void {
		if (this.isCancelled() || this.encodeError || this.muxError) {
			data.close();
			return;
		}

		const transformed = transform ? transform(data) : data;

		if (transformed !== data) {
			data.close();
		}

		if (!transformed) {
			return;
		}

		this.pendingFrames.push(transformed);
		this.capacity.notify();
	}

	/** Encodes pending frames until the encoder queue is full. */
	pumpEncodedFrames(encoder: AudioEncoder): void {
		while (!this.isCancelled() && this.pendingFrames.length > 0) {
			if (this.encodeError || this.muxError) {
				break;
			}
			if (encoder.encodeQueueSize >= ENCODE_BACKPRESSURE_LIMIT) {
				break;
			}

			const frame = this.pendingFrames.shift();
			if (!frame) {
				break;
			}

			encoder.encode(frame);
			frame.close();
			this.capacity.notify();
		}
	}

	/** Muxes an encoded chunk after the ones before it. */
	queueMux(muxer: VideoMuxer, chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata): void {
		this.pendingMuxing = this.pendingMuxing
			.then(async () => {
				if (this.isCancelled()) {
					return;
				}
				await muxer.addAudioChunk(chunk, meta);
				this.wroteAudio = true;
			})
			.catch((error) => {
				this.muxError = error instanceof Error ? error : new Error(String(error));
				this.capacity.notify();
			});
		this.capacity.notify();
	}

	closePendingFrames(): void {
		for (const frame of this.pendingFrames) {
			frame.close();
		}
		this.pendingFrames.length = 0;
	}
}

function isPassthroughAudioCodec(codec: string | undefined): boolean {
	if (!codec) {
		return false;
	}

	const normalizedCodec = codec.toLowerCase();
	return (
		normalizedCodec === MP4_AUDIO_CODEC ||
		normalizedCodec === "aac" ||
		normalizedCodec.startsWith("mp4a.40.2")
	);
}

/** A copy of `src` at `newTimestamp`. */
function cloneWithTimestamp(src: AudioData, newTimestamp: number): AudioData {
	const isPlanar = src.format?.includes("planar") ?? false;
	const numPlanes = isPlanar ? src.numberOfChannels : 1;

	let totalSize = 0;
	for (let planeIndex = 0; planeIndex < numPlanes; planeIndex++) {
		totalSize += src.allocationSize({ planeIndex });
	}

	const buffer = new ArrayBuffer(totalSize);
	let offset = 0;

	for (let planeIndex = 0; planeIndex < numPlanes; planeIndex++) {
		const planeSize = src.allocationSize({ planeIndex });
		src.copyTo(new Uint8Array(buffer, offset, planeSize), { planeIndex });
		offset += planeSize;
	}

	return new AudioData({
		format: src.format!,
		sampleRate: src.sampleRate,
		numberOfFrames: src.numberOfFrames,
		numberOfChannels: src.numberOfChannels,
		timestamp: newTimestamp,
		data: buffer,
	});
}

function cloneEncodedAudioChunkWithTimestamp(
	src: EncodedAudioChunk,
	newTimestamp: number,
): EncodedAudioChunk {
	const data = new Uint8Array(src.byteLength);
	src.copyTo(data);

	return new EncodedAudioChunk({
		type: src.type,
		timestamp: newTimestamp,
		duration: src.duration ?? undefined,
		data,
	});
}

/**
 * Writes AAC into the WebCodecs muxer: copies an AAC source as it is, re-encodes a demuxed
 * stream without its trimmed parts, or encodes the offline mix chunk by chunk.
 */
export class AacTranscoder {
	constructor(private readonly job: AudioExportJob) {}

	/**
	 * Copies the demuxed AAC track into the muxer as it is (timestamps from 0); false for other
	 * codecs. Their track is left unread: an open read keeps the demuxer from serving the
	 * re-encode that follows.
	 */
	async passthroughAudioStream(
		demuxer: WebDemuxer,
		audioConfig: AudioDecoderConfig,
		muxer: VideoMuxer,
	): Promise<boolean> {
		if (!isPassthroughAudioCodec(audioConfig.codec)) {
			return false;
		}

		let reader: ReadableStreamDefaultReader<EncodedAudioChunk> | null = null;
		let wroteAudio = false;
		let passthroughTimestampOffsetUs: number | null = null;

		try {
			reader = demuxer.read("audio").getReader();
			while (!this.job.cancelled) {
				const { done, value: chunk } = await reader.read();
				if (done || !chunk) break;

				passthroughTimestampOffsetUs ??= chunk.timestamp;

				const normalizedTimestamp = Math.max(
					0,
					chunk.timestamp - passthroughTimestampOffsetUs,
				);
				const outputChunk =
					passthroughTimestampOffsetUs === 0
						? chunk
						: cloneEncodedAudioChunkWithTimestamp(chunk, normalizedTimestamp);

				await muxer.addAudioChunk(
					outputChunk,
					wroteAudio
						? undefined
						: {
								decoderConfig: audioConfig,
							},
				);
				wroteAudio = true;
			}
		} finally {
			if (reader) {
				try {
					await reader.cancel();
				} catch {
					// reader already closed
				}
			}
		}

		return wroteAudio;
	}

	/**
	 * Re-encodes the demuxed audio without the trimmed parts, its timestamps moved up over
	 * them. False when there is no audio track or it cannot be decoded or encoded here.
	 */
	async processTrimOnlyAudio(
		demuxer: WebDemuxer,
		muxer: VideoMuxer,
		sortedTrims: TrimLikeRegion[],
	): Promise<boolean> {
		let audioConfig: AudioDecoderConfig;
		try {
			audioConfig = await demuxer.getDecoderConfig("audio");
		} catch {
			console.warn("[AudioProcessor] No audio track found, skipping");
			return false;
		}

		const codecCheck = await AudioDecoder.isConfigSupported(audioConfig);
		if (!codecCheck.supported) {
			console.warn("[AudioProcessor] Audio codec not supported:", audioConfig.codec);
			return false;
		}

		const audioStream = demuxer.read("audio");

		let sourceTimestampOffsetUs: number | null = null;

		return this.transcodeAudioStream(audioStream, audioConfig, muxer, {
			observeChunkTimestampUs: (timestampUs) => {
				sourceTimestampOffsetUs ??= timestampUs;
			},
			shouldSkipChunk: (timestampMs) => isInTrimRegion(timestampMs, sortedTrims),
			transformAudioData: (data) => {
				const timestampMs = data.timestamp / 1000;
				const trimOffsetMs = computeTrimOffset(timestampMs, sortedTrims);
				const adjustedTimestampUs =
					data.timestamp - (sourceTimestampOffsetUs ?? 0) - trimOffsetMs * 1000;
				return cloneWithTimestamp(data, Math.max(0, adjustedTimestampUs));
			},
		});
	}

	private async transcodeAudioStream(
		audioStream: ReadableStream<EncodedAudioChunk>,
		audioConfig: AudioDecoderConfig,
		muxer: VideoMuxer,
		options: TranscodeAudioOptions = {},
	): Promise<boolean> {
		const session = new AudioTranscodeSession(() => this.job.cancelled);

		const sampleRate = audioConfig.sampleRate || 48_000;
		const channels = audioConfig.numberOfChannels || 2;
		const encodeConfig: AudioEncoderConfig = {
			codec: MP4_AUDIO_CODEC,
			sampleRate,
			numberOfChannels: channels,
			bitrate: AUDIO_BITRATE,
		};

		const encodeSupport = await AudioEncoder.isConfigSupported(encodeConfig);
		if (!encodeSupport.supported) {
			console.warn("[AudioProcessor] AAC encoding not supported, skipping audio");
			return false;
		}

		const encoder = new AudioEncoder({
			output: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => {
				session.queueMux(muxer, chunk, meta);
			},
			error: (error: DOMException) => {
				session.encodeError = new Error(`[AudioProcessor] Encode error: ${error.message}`);
				session.capacity.notify();
			},
		});

		encoder.configure(encodeConfig);

		const decoder = new AudioDecoder({
			output: (data: AudioData) => {
				session.acceptDecoded(data, options.transformAudioData);
			},
			error: (error: DOMException) => {
				session.decodeError = new Error(`[AudioProcessor] Decode error: ${error.message}`);
				session.capacity.notify();
			},
		});
		decoder.configure(audioConfig);

		let reader: ReadableStreamDefaultReader<EncodedAudioChunk> | null = null;

		try {
			reader = audioStream.getReader();
			await this.decodeAudioChunks(reader, decoder, encoder, session, options);

			if (decoder.state === "configured") {
				await decoder.flush();
			}

			await this.drainAudioEncoder(encoder, session);
		} finally {
			session.capacity.notify();
			if (reader) {
				try {
					await reader.cancel();
				} catch {
					// reader already closed
				}
			}

			session.closePendingFrames();

			if (decoder.state === "configured") {
				decoder.close();
			}

			if (encoder.state === "configured") {
				encoder.close();
			}
		}

		return session.wroteAudio;
	}

	/** Reads and decodes the stream, encoding decoded frames as the queues allow. */
	private async decodeAudioChunks(
		reader: ReadableStreamDefaultReader<EncodedAudioChunk>,
		decoder: AudioDecoder,
		encoder: AudioEncoder,
		session: AudioTranscodeSession,
		options: TranscodeAudioOptions,
	): Promise<void> {
		while (!this.job.cancelled) {
			session.failIfNeeded();

			const { done, value: chunk } = await reader.read();
			if (done || !chunk) break;

			options.observeChunkTimestampUs?.(chunk.timestamp);
			const timestampMs = chunk.timestamp / 1000;
			if (options.shouldSkipChunk?.(timestampMs)) continue;

			decoder.decode(chunk);
			session.pumpEncodedFrames(encoder);

			while (
				!this.job.cancelled &&
				(decoder.decodeQueueSize > DECODE_BACKPRESSURE_LIMIT ||
					session.pendingFrames.length > DECODE_BACKPRESSURE_LIMIT ||
					encoder.encodeQueueSize >= ENCODE_BACKPRESSURE_LIMIT)
			) {
				session.failIfNeeded();
				session.pumpEncodedFrames(encoder);
				await session.capacity.wait();
			}
		}
	}

	/** Encodes the frames still pending, flushes the encoder and waits for the muxer. */
	private async drainAudioEncoder(
		encoder: AudioEncoder,
		session: AudioTranscodeSession,
	): Promise<void> {
		const { pendingFrames } = session;
		while (!this.job.cancelled && (pendingFrames.length > 0 || encoder.encodeQueueSize > 0)) {
			session.failIfNeeded();
			session.pumpEncodedFrames(encoder);
			if (pendingFrames.length > 0 || encoder.encodeQueueSize > 0) {
				await session.capacity.wait();
			}
		}

		session.failIfNeeded();

		if (encoder.state === "configured") {
			await encoder.flush();
		}

		await session.pendingMuxing;
		session.failIfNeeded();
	}

	// Render timeline in chunks and encode each chunk to the muxer immediately.
	// Memory is bounded to ~OFFLINE_CHUNK_DURATION_SEC of PCM per chunk
	// instead of holding the entire output buffer in memory.
	async renderAndEncodeChunked(
		mixer: OfflineAudioMixer,
		prepared: PreparedOfflineRender,
		muxer: VideoMuxer,
	): Promise<void> {
		const { numChannels } = prepared;
		const totalOutputSec = Math.max(prepared.outputDurationMs / 1000, 0.01);

		let encodeError: Error | null = null;
		let muxError: Error | null = null;
		let pendingMuxing = Promise.resolve();
		let wroteFirstChunk = false;

		const encodeConfig: AudioEncoderConfig = {
			codec: MP4_AUDIO_CODEC,
			sampleRate: OFFLINE_AUDIO_SAMPLE_RATE,
			numberOfChannels: numChannels,
			bitrate: AUDIO_BITRATE,
		};

		const supported = await AudioEncoder.isConfigSupported(encodeConfig);
		if (!supported.supported) {
			console.warn("[AudioProcessor] AAC encoding not supported for offline audio");
			return;
		}

		const encoder = new AudioEncoder({
			output: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => {
				pendingMuxing = pendingMuxing
					.then(async () => {
						if (this.job.cancelled) return;
						await muxer.addAudioChunk(chunk, wroteFirstChunk ? undefined : meta);
						wroteFirstChunk = true;
					})
					.catch((error) => {
						muxError = error instanceof Error ? error : new Error(String(error));
					});
			},
			error: (error: DOMException) => {
				encodeError = new Error(`Audio encode error: ${error.message}`);
			},
		});
		encoder.configure(encodeConfig);

		try {
			await mixer.renderChunked(
				prepared,
				totalOutputSec,
				async (rendered, outputOffsetSec) => {
					if (encodeError) throw encodeError;
					if (muxError) throw muxError;
					await this.feedBufferToEncoder(encoder, rendered, outputOffsetSec);
				},
			);

			if (encodeError) throw encodeError;
			if (muxError) throw muxError;

			if (encoder.state === "configured") {
				await encoder.flush();
			}

			await pendingMuxing;

			if (encodeError) throw encodeError;
			if (muxError) throw muxError;
		} finally {
			if (encoder.state === "configured") {
				encoder.close();
			}
		}
	}

	// Feed a rendered AudioBuffer chunk to an AudioEncoder with a timestamp offset.
	private async feedBufferToEncoder(
		encoder: AudioEncoder,
		buffer: AudioBuffer,
		timestampOffsetSec: number,
	): Promise<void> {
		const sampleRate = buffer.sampleRate;
		const numChannels = buffer.numberOfChannels;
		const totalFrames = buffer.length;

		for (
			let offset = 0;
			offset < totalFrames && !this.job.cancelled;
			offset += OFFLINE_ENCODE_CHUNK_FRAMES
		) {
			const frameCount = Math.min(OFFLINE_ENCODE_CHUNK_FRAMES, totalFrames - offset);

			const planarData = new Float32Array(frameCount * numChannels);
			for (let ch = 0; ch < numChannels; ch++) {
				const channelData = buffer.getChannelData(ch);
				planarData.set(channelData.subarray(offset, offset + frameCount), ch * frameCount);
			}

			const audioData = new AudioData({
				format: "f32-planar",
				sampleRate,
				numberOfFrames: frameCount,
				numberOfChannels: numChannels,
				timestamp: Math.round((offset / sampleRate + timestampOffsetSec) * 1_000_000),
				data: planarData,
			});

			encoder.encode(audioData);
			audioData.close();

			while (encoder.encodeQueueSize >= ENCODE_BACKPRESSURE_LIMIT && !this.job.cancelled) {
				await new Promise((r) => setTimeout(r, 1));
			}
		}
	}
}
