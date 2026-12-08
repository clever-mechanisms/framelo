import { useEffect, useRef, useState } from "react";
import { resolveMediaResourceUrl } from "@/lib/exporter/localMediaSource";
import { getLocalMediaServerPath } from "@/lib/localMediaUrl";
import { fromFileUrl } from "@/lib/project/projectPersistence";
import type { AudioPeaksData } from "@/lib/scene/model/audioTypes";
import { getVersionedAudioResourceUrl } from "../../waveform/audioResourceVersion";
import { WAVEFORM_DEFAULT_PEAK_COUNT, waveformGenerator } from "../../waveform/WaveformGenerator";

const EMPTY_FALLBACK_RESOURCES: string[] = [];

function buildSidecarAudioCandidates(sourcePath: string): string[] {
	const lastSlash = sourcePath.lastIndexOf("/");
	const dir = lastSlash >= 0 ? sourcePath.slice(0, lastSlash + 1) : "";
	const fileName = lastSlash >= 0 ? sourcePath.slice(lastSlash + 1) : sourcePath;
	const dotIndex = fileName.lastIndexOf(".");
	const baseName = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;

	return [
		`${dir}${baseName}.system.wav`,
		`${dir}${baseName}.mic.wav`,
		`${dir}${baseName}.system.m4a`,
		`${dir}${baseName}.mic.m4a`,
		`${dir}${baseName}.system.webm`,
		`${dir}${baseName}.mic.webm`,
	];
}

/** Sidecar audio files recorded next to a local source, from its path or URL. */
function getSourceSidecarCandidates(mediaResource: string): string[] {
	const localSourcePath =
		getLocalMediaServerPath(mediaResource) ||
		(/^file:\/\//i.test(mediaResource) ? fromFileUrl(mediaResource) : mediaResource);
	return localSourcePath ? buildSidecarAudioCandidates(localSourcePath) : [];
}

interface TimelineAudioPeaksOptions {
	enableSourceSidecarFallback?: boolean;
	fallbackResources?: string[];
	peakCount?: number;
	resourceVersion?: number;
}

export interface TimelineAudioPeaksResult {
	peaks: AudioPeaksData | null;
	loading: boolean;
	/** True once the current request finished (with or without peaks), or when there is none. */
	settled: boolean;
}

export function useTimelineAudioPeaks(
	mediaResource: string | null | undefined,
	options: TimelineAudioPeaksOptions = {},
): TimelineAudioPeaksResult {
	const [peaks, setPeaks] = useState<AudioPeaksData | null>(null);
	const [loading, setLoading] = useState(false);
	const [settledRequestKey, setSettledRequestKey] = useState<string | null>(null);
	const sourceRef = useRef(mediaResource);
	const enableSourceSidecarFallback = options.enableSourceSidecarFallback ?? false;
	const fallbackResources = options.fallbackResources ?? EMPTY_FALLBACK_RESOURCES;
	const peakCount = options.peakCount ?? WAVEFORM_DEFAULT_PEAK_COUNT;
	const resourceVersion = options.resourceVersion ?? 0;
	const requestKey = mediaResource ? `${mediaResource}::${peakCount}::${resourceVersion}` : null;

	useEffect(() => {
		sourceRef.current = mediaResource;
		setPeaks(null);
		if (!mediaResource) {
			setLoading(false);
			return;
		}

		setLoading(true);
		let cancelled = false;
		const settle = () => {
			if (!cancelled && sourceRef.current === mediaResource) {
				setLoading(false);
				setSettledRequestKey(`${mediaResource}::${peakCount}::${resourceVersion}`);
			}
		};

		const run = async () => {
			const tryGenerate = async (resource: string): Promise<AudioPeaksData> => {
				const resolvedUrl = await resolveMediaResourceUrl(resource);
				const versionedUrl = getVersionedAudioResourceUrl(resolvedUrl, resourceVersion);
				return waveformGenerator.generate(versionedUrl, peakCount, resourceVersion);
			};

			try {
				const result = await tryGenerate(mediaResource);
				if (!cancelled && sourceRef.current === mediaResource) {
					setPeaks(result);
				}
				settle();
				return;
			} catch {
				// fallthrough
			}

			if (!enableSourceSidecarFallback && fallbackResources.length === 0) {
				settle();
				return;
			}

			const sourceSidecarCandidates = enableSourceSidecarFallback
				? getSourceSidecarCandidates(mediaResource)
				: [];

			const candidates = Array.from(
				new Set([...fallbackResources, ...sourceSidecarCandidates]),
			);
			for (const candidate of candidates) {
				try {
					const result = await tryGenerate(candidate);
					if (!cancelled && sourceRef.current === mediaResource) {
						setPeaks(result);
					}
					settle();
					return;
				} catch {
					// try next
				}
			}

			settle();
		};

		void run();

		return () => {
			cancelled = true;
		};
	}, [mediaResource, enableSourceSidecarFallback, fallbackResources, peakCount, resourceVersion]);

	return { peaks, loading, settled: requestKey === null || settledRequestKey === requestKey };
}
