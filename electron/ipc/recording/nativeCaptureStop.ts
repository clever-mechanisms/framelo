import fs from "node:fs/promises";
import { ipcState } from "../../ipcCore/state";
import { moveFileWithOverwrite } from "../../ipcCore/utils";
import {
	type AudioMixPlan,
	type AudioMixReservation,
	backgroundAudioMixer,
} from "./backgroundAudioMix";
import { recordNativeCaptureDiagnostics } from "./diagnostics";
import {
	finalizeStoredVideo,
	inheritedMacCaptureDiagnostics,
	recoverNativeMacCaptureOutput,
	repairNativeMacCaptureFiles,
} from "./mac";
import {
	assertRequestedMacAudioArtifacts,
	muxNativeMacRecordingWithAudio,
	prepareNativeMacAudioCompanions,
} from "./macAudioCompanions";
import { getFileSizeIfPresent } from "./mediaProbe";
import { waitForNativeCaptureStop } from "./nativeCaptureHelper";
import type { NativeCaptureSessionControl as NativeCaptureSession } from "./nativeCaptureTypes";
import { finalizeNativeWebcamSession } from "./nativeWebcamSession";

/**
 * Moves the stopped capture's audio sidecars into place and checks the requested audio.
 * Returns the system + microphone mix still to run, if any.
 */
async function prepareStoppedCaptureAudio(
	finalVideoPath: string,
	systemAudioPath: string | null,
	microphonePath: string | null,
): Promise<AudioMixPlan | null> {
	let audioArtifactsVerified = false;
	let mixPlan: AudioMixPlan | null = null;
	if (systemAudioPath || microphonePath) {
		// The sidecars move into place and are checked now; the system +
		// microphone mix runs after Stop returns (backgroundAudioMix.ts), since
		// the editor plays the sidecars and does not need it.
		const companions = await prepareNativeMacAudioCompanions(
			finalVideoPath,
			systemAudioPath,
			microphonePath,
			{ freshRecording: true },
		);
		audioArtifactsVerified = companions.artifactsVerified;
		mixPlan = companions.mixPlan;
		console.log(
			mixPlan
				? "[stop-native] Audio companions ready; mixing them in the background"
				: "[stop-native] Audio companions ready; nothing to mix",
		);
	} else {
		console.log("[stop-native] No separate audio tracks to mux");
	}

	if (!audioArtifactsVerified) {
		await assertRequestedMacAudioArtifacts({
			videoPath: finalVideoPath,
			systemAudioPath,
			microphonePath,
		});
	}
	return mixPlan;
}

/**
 * Finalizes a capture whose helper died while stopping, from the files it left.
 * Null when the files are missing or can't be finalized.
 */
async function finalizeFallbackCapture(
	fallbackPath: string,
	fallbackSystemAudioPath: string | null,
	fallbackMicrophonePath: string | null,
	webcamOutput: string,
) {
	try {
		await fs.access(fallbackPath);
		console.log("[stop-native-screen-recording] Recovering with fallback path:", fallbackPath);
		// The helper died while stopping: its files may still be fragmented.
		await repairNativeMacCaptureFiles([
			fallbackPath,
			fallbackSystemAudioPath,
			fallbackMicrophonePath,
		]);
		let fallbackArtifactsVerified = false;
		if (fallbackSystemAudioPath || fallbackMicrophonePath) {
			const fallbackMuxResult = await muxNativeMacRecordingWithAudio(
				fallbackPath,
				fallbackSystemAudioPath,
				fallbackMicrophonePath,
			);
			fallbackArtifactsVerified = fallbackMuxResult?.artifactsVerified === true;
		}
		if (!fallbackArtifactsVerified) {
			await assertRequestedMacAudioArtifacts({
				videoPath: fallbackPath,
				systemAudioPath: fallbackSystemAudioPath,
				microphonePath: fallbackMicrophonePath,
			});
		}
		return await finalizeNativeWebcamSession(
			await finalizeStoredVideo(fallbackPath),
			webcamOutput,
		);
	} catch {
		// File doesn't exist or isn't accessible
		return null;
	}
}

/** After a failed stop: record what happened and salvage whatever the helper wrote. */
async function recoverFailedNativeCaptureStop(session: NativeCaptureSession, error: unknown) {
	console.error("Failed to stop native ScreenCaptureKit recording:", error);
	const fallbackPath = session.targetPath;
	const fallbackSystemAudioPath = session.systemAudioPath;
	const fallbackMicrophonePath = session.microphonePath;
	const webcamOutput = session.output;
	const fallbackFileSizeBytes = await getFileSizeIfPresent(fallbackPath);
	session.reset();

	recordNativeCaptureDiagnostics({
		backend: "mac-screencapturekit",
		phase: "stop",
		...inheritedMacCaptureDiagnostics(ipcState.lastNativeCaptureDiagnostics),
		outputPath: fallbackPath,
		systemAudioPath: fallbackSystemAudioPath,
		microphonePath: fallbackMicrophonePath,
		processOutput: session.output.trim() || undefined,
		fileSizeBytes: fallbackFileSizeBytes,
		error: String(error),
	});

	// Try to recover: if the target file exists on disk, finalize with it
	if (fallbackPath) {
		const finalized = await finalizeFallbackCapture(
			fallbackPath,
			fallbackSystemAudioPath,
			fallbackMicrophonePath,
			webcamOutput,
		);
		if (finalized) return finalized;
	}

	const recovered = await recoverNativeMacCaptureOutput(session);
	if (recovered) {
		return recovered;
	}

	return {
		success: false,
		message: "Failed to stop native ScreenCaptureKit recording",
		error: String(error),
	};
}

/** Stops the active native capture and finalizes its video, audio and webcam. */
export async function stopActiveNativeScreenCapture(session: NativeCaptureSession) {
	// Claimed once the audio checks pass; started once the video is finalized.
	let backgroundMix: AudioMixReservation | null = null;
	try {
		if (!session.process) {
			throw new Error("Native capture helper process is not running");
		}

		const process = session.process;
		const preferredVideoPath = session.targetPath;
		const preferredSystemAudioPath = session.systemAudioPath;
		const preferredMicrophonePath = session.microphonePath;
		console.log(
			"[stop-native] Audio paths — system:",
			preferredSystemAudioPath,
			"mic:",
			preferredMicrophonePath,
		);
		session.requestStop();
		// Large recordings can take a while to finalize; the watchdog only gives up
		// once the helper stops logging and its outputs stop growing.
		process.stdin.write("stop\n");
		const tempVideoPath = await waitForNativeCaptureStop(process, session, {
			progressPaths: [preferredVideoPath, preferredSystemAudioPath, preferredMicrophonePath],
		});
		console.log("[stop-native] Helper stopped, tempVideoPath:", tempVideoPath);

		const finalVideoPath = preferredVideoPath ?? tempVideoPath;
		if (tempVideoPath !== finalVideoPath) {
			await moveFileWithOverwrite(tempVideoPath, finalVideoPath);
		}

		const mixPlan = await prepareStoppedCaptureAudio(
			finalVideoPath,
			preferredSystemAudioPath,
			preferredMicrophonePath,
		);
		// Before the capture state clears: from here on the recording is never
		// offered for crash recovery while its mix is pending in this process.
		backgroundMix = mixPlan ? backgroundAudioMixer.reserve(finalVideoPath) : null;
		session.reset();

		// A new capture may reset the shared output while video finalization awaits I/O.
		const webcamOutput = session.output;
		// The helper only reports an output path once every AVAssetWriter completed.
		// With a mix pending, the capture marker stays until the mix is in place.
		const finalized = await finalizeStoredVideo(finalVideoPath, {
			writerCompleted: true,
			keepCaptureMarker: backgroundMix !== null,
		});
		if (backgroundMix && mixPlan) {
			backgroundMix.start(mixPlan);
			backgroundMix = null;
		}
		return await finalizeNativeWebcamSession(finalized, webcamOutput);
	} catch (error) {
		// The stop failed before its mix started: the fallback below mixes synchronously.
		backgroundMix?.abandon();
		return recoverFailedNativeCaptureStop(session, error);
	}
}
