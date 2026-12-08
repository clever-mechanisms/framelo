import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import { COMPANION_AUDIO_LAYOUTS } from "../../ipcCore/constants";
import type { CompanionAudioCandidate } from "../../ipcCore/types";
import { parseJsonWithByteOrderMark } from "../../ipcCore/utils";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { hasInlineMicrophoneAudio } from "./inlineAudioSource";
import { getEmbeddedAudioInfo } from "./mediaProbe";
import { isLibrarySequenceSource } from "./sequenceSource";

/**
 * The audio sidecars ("companions") next to a recording: which exist, which are silent,
 * their recorded start delays, and which of them the editor should play.
 */

const execFileAsync = promisify(execFile);

type CompanionAudioTimingMetadata = {
	startDelayMs?: number;
};

/** Only discard confirmed digital silence after decoding the entire audio stream.
 * A low peak threshold can discard quiet speech, and a failed/partial probe says
 * nothing about samples that were not decoded. Keep those tracks available.
 */
export async function isCompanionAudioSilent(filePath: string): Promise<boolean> {
	try {
		const { stderr } = await execFileAsync(
			getFfmpegBinaryPath(),
			[
				"-hide_banner",
				"-nostdin",
				"-nostats",
				"-xerror",
				"-i",
				filePath,
				"-map",
				"0:a:0",
				"-af",
				"astats=reset=0:measure_perchannel=none:measure_overall=Peak_level+Number_of_samples",
				"-f",
				"null",
				"-",
			],
			{ timeout: 20000, maxBuffer: 10 * 1024 * 1024 },
		);
		const overall = stderr.slice(stderr.lastIndexOf("Overall"));
		const peak = /Peak level dB:\s*(-inf|[-+\d.]+)/i.exec(overall)?.[1];
		const samples = Number(/Number of samples:\s*([\d.]+)/i.exec(overall)?.[1]);
		return peak?.toLowerCase() === "-inf" && Number.isFinite(samples) && samples > 0;
	} catch {
		return false;
	}
}

export async function getUsableCompanionAudioCandidates(
	videoPath: string,
): Promise<CompanionAudioCandidate[]> {
	const basePath = videoPath.replace(/\.[^.]+$/u, "");
	const candidates: CompanionAudioCandidate[] = [];

	for (const layout of COMPANION_AUDIO_LAYOUTS) {
		const systemPath = `${basePath}${layout.systemSuffix}`;
		const micPath = `${basePath}${layout.micSuffix}`;
		const usablePaths: string[] = [];

		for (const companionPath of [systemPath, micPath]) {
			try {
				const stat = await fs.stat(companionPath);
				if (stat.size > 0) {
					usablePaths.push(companionPath);
				}
			} catch {
				// Missing companion audio is expected for many recordings.
			}
		}

		if (usablePaths.length > 0) {
			candidates.push({
				layout: layout.layout,
				systemPath,
				micPath,
				usablePaths,
			});
		}
	}

	return candidates;
}

async function readCompanionAudioTimingMetadata(
	companionPath: string,
): Promise<CompanionAudioTimingMetadata | null> {
	try {
		const raw = await fs.readFile(`${companionPath}.json`, "utf8");
		const parsed = parseJsonWithByteOrderMark<CompanionAudioTimingMetadata | null>(raw);
		if (!parsed || typeof parsed !== "object") {
			return null;
		}

		return parsed;
	} catch {
		return null;
	}
}

export async function getCompanionAudioStartDelayMs(companionPath: string) {
	const metadata = await readCompanionAudioTimingMetadata(companionPath);
	const startDelayMs = metadata?.startDelayMs;
	if (!Number.isFinite(startDelayMs) || (startDelayMs ?? 0) < 0) {
		return null;
	}

	return Math.round(startDelayMs ?? 0);
}

export async function getCompanionAudioFallbackPaths(videoPath: string) {
	const { paths } = await getCompanionAudioFallbackInfo(videoPath);
	return paths;
}

/**
 * Drops microphone companions that recorded only silence (not for library sequences,
 * whose companions are kept as they are), and candidates left with no usable path.
 */
async function dropSilentMicrophones(
	videoPath: string,
	candidates: CompanionAudioCandidate[],
): Promise<{ candidates: CompanionAudioCandidate[]; silentPaths: Set<string> }> {
	const silentPaths = new Set<string>();
	if (isLibrarySequenceSource(videoPath)) {
		return { candidates, silentPaths };
	}

	const microphonePaths = new Set(
		candidates.flatMap((candidate) =>
			candidate.usablePaths.includes(candidate.micPath) ? [candidate.micPath] : [],
		),
	);
	for (const microphonePath of microphonePaths) {
		if (await isCompanionAudioSilent(microphonePath)) silentPaths.add(microphonePath);
	}
	const audibleCandidates = candidates
		.map((candidate) => ({
			...candidate,
			usablePaths: candidate.usablePaths.filter((filePath) => !silentPaths.has(filePath)),
		}))
		.filter((candidate) => candidate.usablePaths.length > 0);
	return { candidates: audibleCandidates, silentPaths };
}

function getAllUsableCompanionPaths(candidates: CompanionAudioCandidate[]) {
	return Array.from(new Set(candidates.flatMap((candidate) => candidate.usablePaths)));
}

/** What the macOS companions (all but the PCM pair) of a recording with embedded audio provide. */
function describeMacCompanions(candidates: CompanionAudioCandidate[]) {
	const isMac = (candidate: CompanionAudioCandidate) => candidate.layout !== "pcm-wav";
	const hasSystem = (candidate: CompanionAudioCandidate) =>
		candidate.usablePaths.includes(candidate.systemPath);
	const hasMic = (candidate: CompanionAudioCandidate) =>
		candidate.usablePaths.includes(candidate.micPath);

	return {
		hasUsableSystemCompanion: candidates.some(
			(candidate) => isMac(candidate) && hasSystem(candidate),
		),
		usableMicOnlyCompanions: Array.from(
			new Set(
				candidates
					.filter(
						(candidate) =>
							isMac(candidate) && !hasSystem(candidate) && hasMic(candidate),
					)
					.map((candidate) => candidate.micPath),
			),
		),
		hasNativePair: candidates.some(
			(candidate) =>
				isMac(candidate) &&
				candidate.micPath.endsWith(".mic.m4a") &&
				hasSystem(candidate) &&
				hasMic(candidate),
		),
		usablePaths: Array.from(
			new Set(candidates.filter(isMac).flatMap((candidate) => candidate.usablePaths)),
		),
	};
}

/**
 * The audio files to play for a recording whose video has its own audio track, or null
 * when nothing should play besides the video.
 */
function resolveEmbeddedAudioCompanionPaths(
	videoPath: string,
	candidates: CompanionAudioCandidate[],
	nativeMacMix: boolean,
): string[] | null {
	const mac = describeMacCompanions(candidates);
	if (nativeMacMix && !mac.hasNativePair) {
		// A finalized native mix already contains both sources. Adding a lone
		// companion would double that source; replacing it would lose the other.
		return [videoPath];
	}
	if (!mac.hasUsableSystemCompanion && mac.usableMicOnlyCompanions.length > 0) {
		// Browser microphone WAVs supplement embedded system audio. Native
		// mic-only M4As replace the embedded microphone to avoid playing it twice.
		const supplementsVideo = mac.usableMicOnlyCompanions.some((micPath) =>
			micPath.endsWith(".mic.wav"),
		);
		return supplementsVideo
			? [videoPath, ...mac.usableMicOnlyCompanions]
			: mac.usableMicOnlyCompanions;
	}
	if (mac.hasUsableSystemCompanion) {
		// The inline mp4 audio track carries system audio only (the helper skips
		// the microphone while system audio is captured), so returning the video
		// alone drops the mic entirely.  Hand over both mac sidecars instead and
		// let the renderer route them as independent system/mic tracks.
		return mac.usablePaths;
	}

	const companionPaths = Array.from(
		new Set(
			candidates.flatMap((candidate) =>
				candidate.usablePaths.filter(
					(companionPath) => companionPath === candidate.micPath,
				),
			),
		),
	);
	return companionPaths.length > 0 ? [videoPath, ...companionPaths] : null;
}

/** The audio files to play alongside `videoPath`, or null when there are none. */
async function resolveCompanionAudioPaths(
	videoPath: string,
	candidates: CompanionAudioCandidate[],
): Promise<string[] | null> {
	if (isLibrarySequenceSource(videoPath)) {
		return getAllUsableCompanionPaths(candidates);
	}
	const embedded = await getEmbeddedAudioInfo(videoPath);
	if (!embedded.hasAudio) {
		return getAllUsableCompanionPaths(candidates);
	}
	return resolveEmbeddedAudioCompanionPaths(videoPath, candidates, embedded.nativeMacMix);
}

/**
 * Resolve which audio files the editor should play alongside `videoPath`, and
 * the start delay recorded for each.
 *
 * The renderer treats a `.system.`/`.mic.` pair as independent tracks and mutes
 * the video's own track when both are present.  The macOS helper writes system
 * audio to the inline track but keeps both sources as sidecars, so once a mac
 * system sidecar exists the sidecars are authoritative and are returned in place
 * of the video.  Other layouts keep the embedded track and add the mic sidecar.
 */
export async function getCompanionAudioFallbackInfo(videoPath: string): Promise<{
	paths: string[];
	startDelayMsByPath: Record<string, number>;
	silentPaths?: string[];
	/** The video's own audio track is the microphone alone (native, system audio off). */
	embeddedMicrophone?: boolean;
}> {
	const usableCandidates = await getUsableCompanionAudioCandidates(videoPath);
	if (usableCandidates.length === 0) {
		// Native recordings without system audio keep the microphone in the MP4 only.
		return (await hasInlineMicrophoneAudio(videoPath))
			? { paths: [], startDelayMsByPath: {}, embeddedMicrophone: true }
			: { paths: [], startDelayMsByPath: {} };
	}

	const { candidates: companionCandidates, silentPaths } = await dropSilentMicrophones(
		videoPath,
		usableCandidates,
	);
	const silenceResult = silentPaths.size > 0 ? { silentPaths: [...silentPaths] } : {};
	if (companionCandidates.length === 0) {
		return { paths: [], startDelayMsByPath: {}, ...silenceResult };
	}

	const paths = await resolveCompanionAudioPaths(videoPath, companionCandidates);
	if (paths === null) {
		return { paths: [], startDelayMsByPath: {}, ...silenceResult };
	}

	const metadataEntries = await Promise.all(
		paths.map(async (audioPath) => {
			const startDelayMs = await getCompanionAudioStartDelayMs(audioPath);
			if (!Number.isFinite(startDelayMs)) {
				return null;
			}

			return [audioPath, startDelayMs] as const;
		}),
	);

	return {
		...silenceResult,
		paths,
		startDelayMsByPath: Object.fromEntries(
			metadataEntries.filter((entry): entry is readonly [string, number] => entry !== null),
		),
	};
}
