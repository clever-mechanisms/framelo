import { useEffect, useMemo, useState } from "react";
import {
	type AudioLoudnessAnalysis,
	measureAudioBufferLoudness,
} from "@/lib/exporter/audioProcessorShared";
import { resolveMediaElementSource } from "@/lib/exporter/localMediaSource";
import {
	getAudioResourceVersionKey,
	getVersionedAudioResourceUrl,
} from "../waveform/audioResourceVersion";

const PREVIEW_LOUDNESS_SAMPLE_RATE = 8000;
const MAX_LOUDNESS_CACHE_ENTRIES = 64;

const NEUTRAL_LOUDNESS: AudioLoudnessAnalysis = {
	activeRmsDbfs: Number.NEGATIVE_INFINITY,
	peakLinear: 0,
	makeupGain: 1,
	isSilent: true,
};

const loudnessCache = new Map<string, AudioLoudnessAnalysis>();
const pendingAnalyses = new Map<string, Promise<void>>();

export interface LoudnessAnalysisRequest {
	key: string;
	path: string;
	enabled: boolean;
}

function getOfflineAudioContextConstructor(): typeof OfflineAudioContext | null {
	if (typeof window === "undefined") return null;
	const win = window as typeof window & {
		webkitOfflineAudioContext?: typeof OfflineAudioContext;
	};
	return win.OfflineAudioContext ?? win.webkitOfflineAudioContext ?? null;
}

function storeCachedLoudness(cacheKey: string, analysis: AudioLoudnessAnalysis): void {
	if (loudnessCache.size >= MAX_LOUDNESS_CACHE_ENTRIES) {
		const oldestKey = loudnessCache.keys().next().value;
		if (oldestKey !== undefined) {
			loudnessCache.delete(oldestKey);
		}
	}
	loudnessCache.set(cacheKey, analysis);
}

/** Null when the file could not be read this time: a failure is retried, never cached. */
async function decodeAndMeasureUrlLoudness(
	audioPath: string,
	resourceVersion: number,
): Promise<AudioLoudnessAnalysis | null> {
	const OfflineContext = getOfflineAudioContextConstructor();
	if (!OfflineContext || typeof fetch !== "function") {
		return NEUTRAL_LOUDNESS;
	}

	const resolved = await resolveMediaElementSource(audioPath);
	try {
		const versionedUrl = getVersionedAudioResourceUrl(resolved.src, resourceVersion);
		const response = await fetch(versionedUrl);
		if (!response.ok) {
			return null;
		}
		const arrayBuffer = await response.arrayBuffer();
		const ctx = new OfflineContext({
			numberOfChannels: 1,
			length: 1,
			sampleRate: PREVIEW_LOUDNESS_SAMPLE_RATE,
		});
		const decoded = await ctx.decodeAudioData(arrayBuffer);
		return measureAudioBufferLoudness(decoded);
	} catch {
		return null;
	} finally {
		resolved.revoke();
	}
}

function measureAudioPathLoudnessCached(audioPath: string, resourceVersion: number): Promise<void> {
	const cacheKey = getAudioResourceVersionKey(audioPath, resourceVersion);
	const inflight = pendingAnalyses.get(cacheKey);
	if (inflight) {
		return inflight;
	}

	const promise = decodeAndMeasureUrlLoudness(audioPath, resourceVersion)
		.catch(() => null)
		.then((analysis) => {
			if (analysis) storeCachedLoudness(cacheKey, analysis);
			pendingAnalyses.delete(cacheKey);
		});
	pendingAnalyses.set(cacheKey, promise);
	return promise;
}

/**
 * Non-blocking cached loudness analysis for preview tracks that have normalization enabled.
 * Returns a map from request `key` to its measured linear makeup gain (defaulting to 1 until ready).
 */
export function useNormalizedAudioGains(
	requests: ReadonlyArray<LoudnessAnalysisRequest>,
	resourceVersion: number,
): Record<string, number> {
	const [analysisVersion, setAnalysisVersion] = useState(0);

	useEffect(() => {
		let cancelled = false;
		const uncached = requests.filter((request) => {
			if (!request.enabled || !request.path) return false;
			const cacheKey = getAudioResourceVersionKey(request.path, resourceVersion);
			return !loudnessCache.has(cacheKey);
		});
		if (uncached.length === 0) return;

		for (const request of uncached) {
			void measureAudioPathLoudnessCached(request.path, resourceVersion).then(() => {
				if (!cancelled) {
					setAnalysisVersion((version) => version + 1);
				}
			});
		}

		return () => {
			cancelled = true;
		};
	}, [requests, resourceVersion]);

	return useMemo(() => {
		void analysisVersion;
		const gains: Record<string, number> = {};
		for (const request of requests) {
			if (!request.enabled || !request.path) continue;
			const cacheKey = getAudioResourceVersionKey(request.path, resourceVersion);
			const cached = loudnessCache.get(cacheKey);
			if (cached) {
				gains[request.key] = cached.makeupGain;
			}
		}
		return gains;
	}, [analysisVersion, requests, resourceVersion]);
}
