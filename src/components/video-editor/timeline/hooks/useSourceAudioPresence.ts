import { useEffect, useState } from "react";
import type { SourceAudioPresence } from "../sourceAudioTracks";

type MetadataProbeResult = {
	success: boolean;
	metadata?: { hasAudio: boolean };
};

/** A failed or unavailable probe is "unknown": the caller then lets the peaks decide. */
export function resolveSourceAudioPresenceFromProbe(
	result: MetadataProbeResult | null | undefined,
): Exclude<SourceAudioPresence, "pending"> {
	if (!result?.success || !result.metadata) return "unknown";
	return result.metadata.hasAudio ? "present" : "absent";
}

export interface SourceAudioPresenceResult {
	presence: SourceAudioPresence;
	/** True once the current probe finished, or when there is none. */
	settled: boolean;
}

/**
 * Whether the source video has an audio stream, from a container probe (`ffmpeg -i`)
 * rather than a full decode. The source track exists based on this alone, so its
 * waveform can wait until the track is shown.
 */
export function useSourceAudioPresence(
	localPath: string | null,
	resourceVersion = 0,
): SourceAudioPresenceResult {
	const requestKey = localPath ? `${localPath}::${resourceVersion}` : null;
	const [result, setResult] = useState<{
		key: string;
		presence: Exclude<SourceAudioPresence, "pending">;
	} | null>(null);

	useEffect(() => {
		if (!localPath || !requestKey) return;
		const probe = window.electronAPI?.probeNativeVideoMetadata;
		let cancelled = false;
		const finish = (presence: Exclude<SourceAudioPresence, "pending">) => {
			if (!cancelled) setResult({ key: requestKey, presence });
		};
		if (probe) {
			probe(localPath)
				.then((response) => finish(resolveSourceAudioPresenceFromProbe(response)))
				.catch(() => finish("unknown"));
		} else {
			finish("unknown");
		}
		return () => {
			cancelled = true;
		};
	}, [localPath, requestKey]);

	if (!requestKey) return { presence: "pending", settled: true };
	if (result?.key !== requestKey) return { presence: "pending", settled: false };
	return { presence: result.presence, settled: true };
}
