import { useEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import {
	SOURCE_AUDIO_FALLBACK_TOAST_ID,
	SOURCE_AUDIO_SILENT_TOAST_ID,
} from "@/lib/scene/model/audioTypes";

interface UseSourceAudioFallbackParams {
	currentSourcePath: string | null;
	refreshKey?: number;
	summarizeErrorMessage: (message: string) => string;
}

interface FallbackDiscovery {
	sourcePath: string;
	refreshKey: number;
	status: "loading" | "ready" | "error";
}

function deriveFallbackStatus(
	currentSourcePath: string | null,
	refreshKey: number,
	discovery: FallbackDiscovery | null,
): FallbackDiscovery["status"] {
	if (!currentSourcePath) return "ready";
	if (discovery?.sourcePath === currentSourcePath && discovery.refreshKey === refreshKey) {
		return discovery.status;
	}
	return "loading";
}

export function useSourceAudioFallback({
	currentSourcePath,
	refreshKey = 0,
	summarizeErrorMessage,
}: UseSourceAudioFallbackParams) {
	const [sourceAudioFallbackPaths, setSourceAudioFallbackPaths] = useState<string[]>([]);
	const [sourceAudioFallbackStartDelayMsByPath, setSourceAudioFallbackStartDelayMsByPath] =
		useState<Record<string, number>>({});
	// The video's own audio track is the microphone alone ("Clean up voice" can use it).
	const [embeddedMicrophone, setEmbeddedMicrophone] = useState(false);
	const previousSourcePathRef = useRef<string | null>(null);
	const [discovery, setDiscovery] = useState<FallbackDiscovery | null>(null);
	// Derive loading during render, before the effect clears the previous source.
	// Otherwise a click in that render can export the previous source's audio list.
	const sourceAudioFallbackStatus = deriveFallbackStatus(
		currentSourcePath,
		refreshKey,
		discovery,
	);

	useEffect(() => {
		let cancelled = false;
		// Refetch when late recording sidecars are finalized after the editor opens.
		void refreshKey;
		const sourceChanged = previousSourcePathRef.current !== currentSourcePath;
		previousSourcePathRef.current = currentSourcePath;
		if (sourceChanged) {
			setSourceAudioFallbackPaths([]);
			setSourceAudioFallbackStartDelayMsByPath({});
			setEmbeddedMicrophone(false);
			// Drop the previous source's silence warning immediately; the new source may
			// have no path or fail its request, and in both cases it must not linger.
			toast.dismiss(SOURCE_AUDIO_SILENT_TOAST_ID);
		}

		if (!currentSourcePath) {
			return () => {
				cancelled = true;
			};
		}

		setDiscovery({ sourcePath: currentSourcePath, refreshKey, status: "loading" });

		void (async () => {
			try {
				const result =
					await window.electronAPI.getVideoAudioFallbackPaths(currentSourcePath);
				if (cancelled) {
					return;
				}
				setDiscovery({
					sourcePath: currentSourcePath,
					refreshKey,
					status: result.success ? "ready" : "error",
				});
				if (!result.success) {
					if (sourceChanged) {
						setSourceAudioFallbackPaths([]);
						setSourceAudioFallbackStartDelayMsByPath({});
						setEmbeddedMicrophone(false);
					}
					toast.warning(
						result.error
							? `Could not load companion audio sources: ${summarizeErrorMessage(result.error)}`
							: "Could not load companion audio sources. Playback and export may miss microphone audio.",
						{ id: SOURCE_AUDIO_FALLBACK_TOAST_ID, duration: 10000 },
					);
					return;
				}

				toast.dismiss(SOURCE_AUDIO_FALLBACK_TOAST_ID);
				setSourceAudioFallbackPaths(result.paths ?? []);
				setSourceAudioFallbackStartDelayMsByPath(result.startDelayMsByPath ?? {});
				setEmbeddedMicrophone(result.embeddedMicrophone === true);

				if ((result.silentPaths ?? []).length > 0) {
					toast.warning(
						"No audio was detected in the microphone track. If you expected speech, check the selected microphone before recording again.",
						{ id: SOURCE_AUDIO_SILENT_TOAST_ID, duration: 15000 },
					);
				} else {
					toast.dismiss(SOURCE_AUDIO_SILENT_TOAST_ID);
				}
			} catch (error) {
				if (!cancelled) {
					setDiscovery({ sourcePath: currentSourcePath, refreshKey, status: "error" });
					if (sourceChanged) {
						setSourceAudioFallbackPaths([]);
						setSourceAudioFallbackStartDelayMsByPath({});
						setEmbeddedMicrophone(false);
					}
					toast.warning(
						`Could not load companion audio sources: ${summarizeErrorMessage(String(error))}`,
						{ id: SOURCE_AUDIO_FALLBACK_TOAST_ID, duration: 10000 },
					);
				}
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [currentSourcePath, refreshKey, summarizeErrorMessage]);

	return {
		sourceAudioFallbackPaths,
		sourceAudioFallbackStartDelayMsByPath,
		sourceAudioFallbackStatus,
		embeddedMicrophone,
	};
}
