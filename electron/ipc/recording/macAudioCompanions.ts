import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { moveFileWithOverwrite } from "../../ipcCore/utils";
import type { AudioMixPlan } from "./backgroundAudioMix";
import { getFinalMacCompanionAudioPath } from "./macCompanionAudio";
import { mixNativeMacAudioIntoVideo, readRecordingDurationSeconds } from "./macInlineAudio";
import { getEmbeddedAudioInfo, getFileSizeIfPresent, hasDecodableAudioSamples } from "./mediaProbe";

export type NativeMacAudioCompanions = {
	/** The requested audio artifacts were already verified, so the caller can skip its own probe pass. */
	artifactsVerified: boolean;
	/** The system + microphone mix the MP4 still needs, or null when there is nothing to mix. */
	mixPlan: AudioMixPlan | null;
};

/** Moves a non-empty audio sidecar to its final name next to the video. */
async function moveMacCompanionIntoPlace(
	videoPath: string,
	sourcePath: string,
	kind: "system" | "mic",
) {
	const finalPath = getFinalMacCompanionAudioPath(videoPath, sourcePath, kind);
	try {
		const stat = await fs.stat(sourcePath);
		if (stat.size > 0 && sourcePath !== finalPath) {
			await moveFileWithOverwrite(sourcePath, finalPath);
		}
	} catch (err) {
		console.error(`[mac-mux] Failed to handle ${kind} audio:`, err);
	}
}

/**
 * Moves the audio sidecars next to the video and checks that the requested audio is
 * decodable (each ffmpeg probe costs ~45 ms at Stop, so the two run together). Does
 * not mix: see {@link muxNativeMacRecordingWithAudio} and backgroundAudioMix.ts.
 */
export async function prepareNativeMacAudioCompanions(
	videoPath: string,
	systemAudioPath?: string | null,
	microphonePath?: string | null,
	options: { freshRecording?: boolean } = {},
): Promise<NativeMacAudioCompanions> {
	console.log("[mac-mux] Finalizing native audio companions.");

	// Keep separate source tracks available for editing even when the MP4 is mixed.
	if (systemAudioPath) await moveMacCompanionIntoPlace(videoPath, systemAudioPath, "system");
	if (microphonePath) await moveMacCompanionIntoPlace(videoPath, microphonePath, "mic");
	if (!systemAudioPath || !microphonePath) {
		return { artifactsVerified: false, mixPlan: null };
	}
	const systemPath = getFinalMacCompanionAudioPath(videoPath, systemAudioPath, "system");
	const micPath = getFinalMacCompanionAudioPath(videoPath, microphonePath, "mic");
	const { nativeMacMix: alreadyMixed, systemSidecarDecodable } =
		await assertRequestedMacAudioArtifacts({
			videoPath,
			systemAudioPath: systemPath,
			microphonePath: micPath,
			assumeUnmixed: options.freshRecording === true,
		});
	return {
		artifactsVerified: true,
		mixPlan: alreadyMixed
			? null
			: {
					videoPath,
					// The assertion already decoded the sidecar; the mix validates its own output.
					systemAudioPath: systemSidecarDecodable ? systemPath : videoPath,
					microphonePath: micPath,
				},
	};
}

/**
 * Prepares the audio companions and mixes system + microphone into the MP4 right
 * away (recovery paths). Resolves to whether the requested audio artifacts were
 * already verified here, so the caller can skip its own probe pass.
 */
export async function muxNativeMacRecordingWithAudio(
	videoPath: string,
	systemAudioPath?: string | null,
	microphonePath?: string | null,
	options: { freshRecording?: boolean } = {},
): Promise<{ artifactsVerified: boolean }> {
	// The mix needs the recording duration; read it while the sidecars are probed.
	const durationPromise =
		systemAudioPath && microphonePath
			? readRecordingDurationSeconds(videoPath).catch(() => Number.NaN)
			: null;
	const { artifactsVerified, mixPlan } = await prepareNativeMacAudioCompanions(
		videoPath,
		systemAudioPath,
		microphonePath,
		options,
	);
	if (mixPlan) {
		await mixNativeMacAudioIntoVideo(
			mixPlan.videoPath,
			mixPlan.systemAudioPath,
			mixPlan.microphonePath,
			(await durationPromise) ?? undefined,
		);
	}
	return { artifactsVerified };
}

/** Resolves to whether the sidecar itself carried decodable audio (false when inline audio stands in). */
async function assertRequestedMacAudioArtifact({
	videoPath,
	audioPath,
	kind,
	allowInlineAudio,
}: {
	videoPath: string;
	audioPath?: string | null;
	kind: "system audio" | "microphone";
	allowInlineAudio: boolean;
}): Promise<boolean> {
	if (!audioPath) return false;
	if (await hasDecodableAudioSamples(audioPath)) return true;
	if (allowInlineAudio && (await hasDecodableAudioSamples(videoPath))) {
		if (((await getFileSizeIfPresent(audioPath)) ?? 0) > 0) {
			// Discovery otherwise treats a nonempty sidecar as authoritative and
			// hides the usable inline audio. Retain its bytes for manual recovery.
			const preservedPath = `${audioPath}.unusable-${randomUUID()}`;
			await fs.rename(audioPath, preservedPath);
			console.warn(`Preserved unreadable ${kind} sidecar at:`, preservedPath);
		}
		return false;
	}
	throw new Error(
		`The requested macOS ${kind} track contains no decodable samples. The video was kept, but the recording could not be finalized with the requested audio.`,
	);
}

export async function assertRequestedMacAudioArtifacts({
	videoPath,
	systemAudioPath,
	microphonePath,
	assumeUnmixed = false,
}: {
	videoPath: string;
	systemAudioPath?: string | null;
	microphonePath?: string | null;
	/** The MP4 was just written by the capture helper, so it cannot hold a finished mix yet. */
	assumeUnmixed?: boolean;
}) {
	const nativeMacMix = Boolean(
		!assumeUnmixed &&
			systemAudioPath &&
			microphonePath &&
			(await getEmbeddedAudioInfo(videoPath)).nativeMacMix,
	);
	// Before finalization, the native MP4 holds system audio when requested,
	// otherwise microphone. Only a completed mix can substitute for both. The two
	// sidecar probes are independent ffmpeg runs, so they run together.
	const [systemSidecarDecodable] = await Promise.all([
		assertRequestedMacAudioArtifact({
			videoPath,
			audioPath: systemAudioPath,
			kind: "system audio",
			allowInlineAudio: true,
		}),
		assertRequestedMacAudioArtifact({
			videoPath,
			audioPath: microphonePath,
			kind: "microphone",
			allowInlineAudio: !systemAudioPath || nativeMacMix,
		}),
	]);
	return { nativeMacMix, systemSidecarDecodable };
}
