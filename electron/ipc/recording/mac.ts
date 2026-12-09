import fs from "node:fs/promises";
import { getKeystrokesPathForVideo } from "../../../src/lib/keystrokes";
import {
	ipcState,
	setCurrentProjectPath,
	setCurrentVideoPath,
	setLastNativeCaptureDiagnostics,
} from "../../ipcCore/state";
import type { NativeCaptureDiagnostics } from "../../ipcCore/types";
import { getTelemetryPathForVideo } from "../../ipcCore/utils";
import { getActivityPathForVideo } from "../cursor/dirtyRects";
import {
	persistPendingCursorTelemetry,
	snapshotCursorTelemetryForPersistence,
} from "../cursor/telemetry";
import { backgroundAudioMixer } from "./backgroundAudioMix";
import { recordNativeCaptureDiagnostics } from "./diagnostics";
import { nativeCaptureLeftoverPaths } from "./hudCrashRecovery";
import {
	assertRequestedMacAudioArtifacts,
	muxNativeMacRecordingWithAudio,
} from "./macAudioCompanions";
import { getFileSizeIfPresent } from "./mediaProbe";
import type { NativeCaptureView } from "./nativeCaptureTypes";
import { finalizeNativeWebcamSession } from "./nativeWebcamSession";
import { clearCaptureMarker, remuxCaptureFile, repairCaptureFile } from "./unfinishedRecordings";
import { validateFinalizedRecording, validateRecordedVideo } from "./videoValidation";

/** The fields a ScreenCaptureKit stop record carries over from the capture's start record. */
export function inheritedMacCaptureDiagnostics(started: NativeCaptureDiagnostics | null) {
	const { sourceId, sourceType, displayId, helperPath, osRelease, supported, helperExists } =
		started ?? {};
	return {
		sourceId: sourceId ?? null,
		sourceType: sourceType ?? "unknown",
		displayId: displayId ?? null,
		helperPath: helperPath ?? null,
		osRelease,
		supported,
		helperExists,
	};
}

/** The last diagnostics, when they describe a ScreenCaptureKit capture. */
function lastMacCaptureDiagnostics() {
	const diagnostics = ipcState.lastNativeCaptureDiagnostics;
	return diagnostics?.backend === "mac-screencapturekit" ? diagnostics : null;
}

function recordMacStopDiagnostics(
	started: NativeCaptureDiagnostics,
	videoPath: string,
	result: { fileSizeBytes: number | null; error?: string },
) {
	recordNativeCaptureDiagnostics({
		backend: "mac-screencapturekit",
		phase: "stop",
		...inheritedMacCaptureDiagnostics(started),
		outputPath: videoPath,
		systemAudioPath: started.systemAudioPath ?? null,
		microphonePath: started.microphonePath ?? null,
		processOutput: started.processOutput,
		...result,
	});
}

export async function finalizeStoredVideo(
	videoPath: string,
	options: {
		writerCompleted?: boolean;
		/** A background audio mix is still pending; it removes the marker once it is in place. */
		keepCaptureMarker?: boolean;
	} = {},
) {
	console.log("[finalize] Optimization active: skipping safety-net muxing.");

	let validation: { fileSizeBytes: number; durationSeconds: number | null };
	try {
		validation = options.writerCompleted
			? await validateFinalizedRecording(videoPath)
			: await validateRecordedVideo(videoPath);
	} catch (error) {
		const started = lastMacCaptureDiagnostics();
		if (started) {
			recordMacStopDiagnostics(started, videoPath, {
				fileSizeBytes: await getFileSizeIfPresent(videoPath),
				error: error instanceof Error ? error.message : String(error),
			});
		}
		throw error;
	}
	// The recording is finished: it no longer needs crash recovery at the next launch.
	if (!options.keepCaptureMarker) {
		await clearCaptureMarker(videoPath).catch((error) => {
			console.warn("[finalize] Failed to remove the capture marker:", error);
		});
	}

	snapshotCursorTelemetryForPersistence();
	setCurrentVideoPath(videoPath);
	setCurrentProjectPath(null);
	try {
		await persistPendingCursorTelemetry(videoPath);
	} catch (error) {
		console.warn("[mac-stop] Failed to persist cursor telemetry:", error);
	}

	const started = lastMacCaptureDiagnostics();
	if (started) {
		recordMacStopDiagnostics(started, videoPath, { fileSizeBytes: validation.fileSizeBytes });
	}

	return {
		success: true,
		path: videoPath,
		message:
			validation.durationSeconds === null
				? `Video stored successfully`
				: `Video stored successfully (${validation.fileSizeBytes} bytes, ${validation.durationSeconds.toFixed(2)}s)`,
	};
}

function getNativeMacCaptureOutputPaths(session: NativeCaptureView) {
	const macDiagnostics = lastMacCaptureDiagnostics();
	// Diagnostics can describe an older capture. Never borrow its sidecars for a
	// different current video, especially when discarding the current capture.
	const matchingDiagnostics =
		!session.targetPath || macDiagnostics?.outputPath === session.targetPath
			? macDiagnostics
			: null;
	return {
		candidatePath: session.targetPath ?? matchingDiagnostics?.outputPath ?? null,
		systemAudioPath: session.systemAudioPath ?? matchingDiagnostics?.systemAudioPath ?? null,
		microphonePath: session.microphonePath ?? matchingDiagnostics?.microphonePath ?? null,
	};
}

/**
 * Deletes the files of the capture that ended last. Returns the deleted capture's files;
 * null while a capture runs or when there is none.
 */
export async function discardNativeMacCaptureOutput(session: NativeCaptureView) {
	if (session.active || session.process) return null;
	const diagnostics = ipcState.lastNativeCaptureDiagnostics;
	const { candidatePath, systemAudioPath, microphonePath } =
		getNativeMacCaptureOutputPaths(session);
	if (!candidatePath) {
		return null;
	}

	// Stop the capture's background mix first, so it cannot publish a deleted video.
	await backgroundAudioMixer.discard(candidatePath);
	await Promise.all(
		[
			candidatePath,
			getTelemetryPathForVideo(candidatePath),
			getActivityPathForVideo(candidatePath),
			getKeystrokesPathForVideo(candidatePath),
			systemAudioPath,
			microphonePath,
			...(await nativeCaptureLeftoverPaths(candidatePath)),
		]
			.filter(
				(filePath): filePath is string => typeof filePath === "string" && filePath !== "",
			)
			.map((filePath) => fs.rm(filePath, { force: true })),
	);
	// File removal yields: leave the diagnostics of a capture that started meanwhile.
	if (ipcState.lastNativeCaptureDiagnostics === diagnostics)
		setLastNativeCaptureDiagnostics(null);
	return { videoPath: candidatePath, systemAudioPath, microphonePath };
}

/** A helper that died mid-capture leaves fragmented files: make them regular first. */
export async function repairNativeMacCaptureFiles(filePaths: Array<string | null>) {
	for (const filePath of filePaths) {
		if (filePath && ((await getFileSizeIfPresent(filePath)) ?? 0) > 0) {
			await repairCaptureFile(filePath, remuxCaptureFile).catch((error) => {
				console.warn(`[mac-recover] Could not repair ${filePath}:`, error);
			});
		}
	}
}

export async function recoverNativeMacCaptureOutput(session: NativeCaptureView) {
	const webcamOutput = session.output;
	// Recovery can inspect or set aside failed sidecars only after capture stops.
	if (session.active || session.process) return null;
	const { candidatePath, systemAudioPath, microphonePath } =
		getNativeMacCaptureOutputPaths(session);

	if (!candidatePath) {
		return null;
	}

	try {
		// A stopped capture whose mix runs in the background (a second Stop, say) is
		// already finalized: mixing it here as well would swap the file under the editor.
		const backgroundMixPending = backgroundAudioMixer.isPending(candidatePath);
		if (!backgroundMixPending) {
			const completedPath = /^Recording stopped\. Output path: (.+)$/m
				.exec(webcamOutput)?.[1]
				?.trim();
			if (completedPath !== candidatePath) {
				await repairNativeMacCaptureFiles([candidatePath, systemAudioPath, microphonePath]);
			}
			const mix =
				systemAudioPath || microphonePath
					? await muxNativeMacRecordingWithAudio(
							candidatePath,
							systemAudioPath,
							microphonePath,
						)
					: null;
			if (!mix?.artifactsVerified) {
				await assertRequestedMacAudioArtifacts({
					videoPath: candidatePath,
					systemAudioPath,
					microphonePath,
				});
			}
		}
		return await finalizeNativeWebcamSession(
			await finalizeStoredVideo(candidatePath, { keepCaptureMarker: backgroundMixPending }),
			webcamOutput,
		);
	} catch (error) {
		recordNativeCaptureDiagnostics({
			backend: "mac-screencapturekit",
			phase: "stop",
			outputPath: candidatePath,
			systemAudioPath,
			microphonePath,
			processOutput: session.output.trim() || undefined,
			fileSizeBytes: await getFileSizeIfPresent(candidatePath),
			error: String(error),
		});
		return null;
	}
}
