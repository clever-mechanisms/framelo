import { getLocalMediaServerPath } from "@/lib/localMediaUrl";
import { fromFileUrl } from "@/lib/project/projectPersistence";
import type { AudioPeaksData } from "@/lib/scene/model/audioTypes";
import { getAudioResourceCacheScope, getAudioResourceVersionKey } from "./audioResourceVersion";
import { reducePeaks } from "./peakBlocks";
import WorkerConstructor from "./waveform.worker?worker";
import { VersionedWaveformCache } from "./waveformCache";

export const WAVEFORM_DEFAULT_PEAK_COUNT = 2048;
const MAX_WAVEFORM_PEAKS = 200_000;
const MAX_WAVEFORM_CACHE_ENTRIES = 24;

/**
 * Waveforms only need per-block peaks, so decode at a low rate. Decoding at the
 * device rate keeps ~690 MB alive for a 30-minute stereo recording.
 */
export const WAVEFORM_DECODE_SAMPLE_RATE = 8000;

type WorkerResponse = { requestId: number; peaks?: Float32Array; error?: string };

/**
 * An OfflineAudioContext never opens an audio output device and is released
 * with the request, unlike a long-lived AudioContext.
 */
async function decodeForWaveform(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
	const OfflineContext =
		window.OfflineAudioContext ??
		(window as typeof window & { webkitOfflineAudioContext?: typeof OfflineAudioContext })
			.webkitOfflineAudioContext;
	const context = new OfflineContext({
		numberOfChannels: 1,
		length: 1,
		sampleRate: WAVEFORM_DECODE_SAMPLE_RATE,
	});
	return context.decodeAudioData(arrayBuffer);
}

function getLocalFilePath(url: string): string | null {
	const served = getLocalMediaServerPath(url);
	if (served) return served;
	return /^file:\/\//i.test(url) ? fromFileUrl(url) : null;
}

function getBoundedPeakCount(peakCount: number, durationSeconds: number) {
	return Math.min(Math.max(peakCount, Math.floor(durationSeconds * 500)), MAX_WAVEFORM_PEAKS);
}

export class WaveformGenerator {
	private worker: Worker | null = null;
	private readonly peaksCache = new VersionedWaveformCache<AudioPeaksData>(
		MAX_WAVEFORM_CACHE_ENTRIES,
	);
	private readonly pending = new Map<string, Promise<AudioPeaksData>>();
	private workerRequestSeq = 0;
	private readonly workerResolvers = new Map<
		number,
		{ resolve: (peaks: Float32Array) => void; reject: (err: Error) => void }
	>();

	/** The worker is created on the first request, not at module load. */
	private getWorker(): Worker {
		if (this.worker) return this.worker;

		const worker = new WorkerConstructor();
		worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
			const { requestId, peaks, error } = event.data;
			const resolver = this.workerResolvers.get(requestId);
			if (!resolver) return;

			this.workerResolvers.delete(requestId);
			if (error) {
				resolver.reject(new Error(error));
			} else if (peaks) {
				resolver.resolve(peaks);
			}
		});

		worker.addEventListener("error", (error: ErrorEvent) => {
			console.error("[WaveformGenerator] Worker fatal error:", error);
			const fatalError = error.error ?? new Error(error.message || "Worker crashed");

			// Reject all pending requests if the worker itself crashes, and start a
			// fresh worker for the next request.
			for (const resolver of this.workerResolvers.values()) {
				resolver.reject(fatalError);
			}
			this.workerResolvers.clear();
			if (this.worker === worker) {
				this.worker = null;
				worker.terminate();
			}
		});

		this.worker = worker;
		return worker;
	}

	private computePeaksWithWorker(decoded: AudioBuffer, samples: number): Promise<Float32Array> {
		return new Promise((resolve, reject) => {
			const worker = this.getWorker();
			const requestId = ++this.workerRequestSeq;
			this.workerResolvers.set(requestId, { resolve, reject });

			const channels: Float32Array[] = [];
			for (let i = 0; i < decoded.numberOfChannels; i++) {
				channels.push(decoded.getChannelData(i));
			}

			try {
				// Transfer the decoded channel storage itself when the runtime allows it;
				// the AudioBuffer is discarded right after this call.
				worker.postMessage(
					{ requestId, channels, samples },
					channels.map((channel) => channel.buffer),
				);
			} catch {
				try {
					const copies = channels.map((channel) => channel.slice());
					worker.postMessage(
						{ requestId, channels: copies, samples },
						copies.map((channel) => channel.buffer),
					);
				} catch (error) {
					this.workerResolvers.delete(requestId);
					reject(error instanceof Error ? error : new Error(String(error)));
				}
			}
		});
	}

	/**
	 * Local files are reduced to peaks by the main process, which streams only the
	 * audio track; fetching and decoding them here buffered the whole file, video
	 * included, when no audio sidecar existed.
	 */
	private async loadPeaks(
		url: string,
		peakCount: number,
	): Promise<{ peaks: Float32Array; durationSeconds: number }> {
		const localPath = getLocalFilePath(url);
		const getAudioWaveformPeaks = window.electronAPI?.getAudioWaveformPeaks;
		if (localPath && getAudioWaveformPeaks) {
			const result = await getAudioWaveformPeaks(localPath).catch(() => null);
			if (result?.success) {
				if (!result.peaks || result.peaks.length === 0) {
					throw new Error("Media has no audio track");
				}
				const durationSeconds = result.durationMs / 1000;
				return {
					peaks: reducePeaks(
						result.peaks,
						getBoundedPeakCount(peakCount, durationSeconds),
					),
					durationSeconds,
				};
			}
		}

		const response = await fetch(url);
		if (!response.ok) {
			throw new Error(`Failed to load media: ${response.status}`);
		}
		const decoded = await decodeForWaveform(await response.arrayBuffer());
		const durationSeconds = decoded.duration;
		const peaks = await this.computePeaksWithWorker(
			decoded,
			getBoundedPeakCount(peakCount, durationSeconds),
		);
		return { peaks, durationSeconds };
	}

	public async generate(
		url: string,
		peakCount = WAVEFORM_DEFAULT_PEAK_COUNT,
		resourceVersion = 0,
	): Promise<AudioPeaksData> {
		const cacheScope = `${getAudioResourceCacheScope(url)}::${peakCount}`;
		const cacheKey = getAudioResourceVersionKey(cacheScope, resourceVersion);
		this.peaksCache.activate(cacheScope, cacheKey);
		const cached = this.peaksCache.get(cacheKey);
		if (cached) return cached;

		const inflight = this.pending.get(cacheKey);
		if (inflight) return inflight;

		const request = (async () => {
			const { peaks, durationSeconds } = await this.loadPeaks(url, peakCount);

			// Robust Normalization: Use 99.5th percentile to avoid being squashed by a single loud spike/pop
			let max = 0;
			const sortedPeaks = [...peaks].sort((a, b) => a - b);
			const percentileIndex = Math.floor(sortedPeaks.length * 0.995);
			const robustMax = sortedPeaks[percentileIndex] || 0;

			// Fallback to absolute max if the percentile is zero (very quiet file)
			if (robustMax === 0) {
				for (const peak of peaks) {
					if (peak > max) max = peak;
				}
			} else {
				max = robustMax;
			}

			if (max > 0) {
				for (let i = 0; i < peaks.length; i++) {
					peaks[i] = Math.min(1, peaks[i] / max);
				}
			}

			const result: AudioPeaksData = {
				peaks,
				durationMs: durationSeconds * 1000,
			};
			this.peaksCache.setIfCurrent(cacheScope, cacheKey, result);
			this.pending.delete(cacheKey);
			return result;
		})().catch((error) => {
			this.pending.delete(cacheKey);
			this.peaksCache.deactivateIfCurrent(cacheScope, cacheKey);
			throw error;
		});

		this.pending.set(cacheKey, request);
		return request;
	}
}

export const waveformGenerator = new WaveformGenerator();
